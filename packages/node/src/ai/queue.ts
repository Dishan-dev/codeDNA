import type { AiProvider, RewordPacket, RewordResult, RewordSchema } from './provider.js';
import { validateRewordResults } from './validate.js';
import { GeminiError } from '../gemini.js';

/**
 * Keeps a free-tier key safe: packets wait a moment and go out together in one request, requests
 * stay under a per-minute limit, temporary failures use backoff, and every
 * failure turns into a plain problem for each packet, so callers show template wording instead.
 * Nothing here ever throws to the page.
 */

export interface QueueOptions {
  /** Most requests a minute. */
  rpm: number;
  /** Most packets in one request. */
  batchSize: number;
  /** How long a packet waits for others to join its request, in ms. */
  batchWindowMs: number;
  /** Maximum retries after the first request. */
  maxRetries: number;
  /** First pause after a retryable failure, in ms. It doubles each try. */
  backoffMs: number;
  /** Longest one request may take, in ms. */
  timeoutMs: number;
  /** How long to pause requests after retries run out, in ms. */
  cooldownMs: number;
  /** For tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/** Defaults per provider: Gemini's free tier allows about 10 requests a minute on Flash. */
export function defaultQueueOptions(kind: AiProvider['kind'], env: Record<string, string | undefined> = {}): QueueOptions {
  const number = (value: string | undefined, min: number, max: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.floor(parsed) : undefined;
  };
  const rpm = number(env.CODEDNA_AI_RPM, 1, 10_000) ?? (kind === 'gemini' ? 10 : kind === 'anthropic' ? 50 : 60);
  return {
    rpm,
    batchSize: number(env.CODEDNA_AI_BATCH, 1, 20) ?? 8,
    batchWindowMs: 150,
    maxRetries: 3,
    backoffMs: 2_000,
    timeoutMs: number(env.CODEDNA_AI_TIMEOUT_MS, 1_000, 300_000) ?? (kind === 'gemini' ? 90_000 : 45_000),
    cooldownMs: 60_000,
  };
}

/** True for "too many requests" from any provider: an HTTP 429 on the error. */
export function isRateLimited(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { status?: unknown }).status === 429;
}


interface Waiting {
  packet: RewordPacket;
  schema: RewordSchema;
  resolve: (result: RewordResult) => void;
}

export interface RewordQueue {
  /** Rewords one packet; resolves with its fields or a plain problem, never rejects. */
  reword: (packet: RewordPacket, schema: RewordSchema) => Promise<RewordResult>;
  /** True while CodeDNA has paused requests to the provider. */
  coolingDown: () => boolean;
  /** Requests sent so far, for status lines and tests. */
  requests: () => number;
}

export function createRewordQueue(provider: AiProvider, options: QueueOptions, describe: (error: unknown) => string = () => 'The AI couldn’t answer this time.'): RewordQueue {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const sent: number[] = [];
  const pending = new Map<string, Waiting[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let pause: { until: number; problem: string } | undefined;
  let count = 0;
  let chain: Promise<void> = Promise.resolve();

  const QUOTA = 'The AI’s free limit was reached, so CodeDNA’s own wording is shown for now.';
  const pausedProblem = () => pause && now() < pause.until ? pause.problem : undefined;

  /** Waits until another request fits in the last minute. */
  async function slot(): Promise<void> {
    for (;;) {
      const minuteAgo = now() - 60_000;
      while (sent.length && sent[0]! <= minuteAgo) sent.shift();
      if (sent.length < options.rpm) break;
      await sleep(sent[0]! - minuteAgo + 5);
    }
    sent.push(now());
  }

  async function send(batch: Waiting[]): Promise<void> {
    // Short ids in the request (p1, p2, …): models copy them back reliably; long keys get garbled.
    const packets = batch.map((item, index) => ({ ...item.packet, id: `p${index + 1}` }));
    const schema = batch[0]!.schema;
    const finish = (results: RewordResult[]) => batch.forEach((item, index) => item.resolve({ ...results[index]!, id: item.packet.id }));
    const fail = (problem: string) => finish(packets.map((packet) => ({ id: packet.id, problem })));
    for (let attempt = 0; ; attempt += 1) {
      const paused = pausedProblem();
      if (paused) return fail(paused);
      await slot();
      count += 1;
      try {
        const reply = await provider.reword(packets, schema, { timeoutMs: options.timeoutMs });
        return finish(validateRewordResults(reply.raw, packets, schema));
      } catch (error) {
        const limited = isRateLimited(error);
        const unavailable = error instanceof GeminiError && error.status === 503;
        const interrupted = error instanceof GeminiError && error.transport === 'interrupted';
        if (!limited && !unavailable && !interrupted) return fail(describe(error));

        const retryAfter = unavailable ? error.retryAfterMs ?? 0 : 0;
        const tries = limited ? options.maxRetries : Math.min(unavailable ? 2 : 1, options.maxRetries);
        // A long Retry-After is better served by the local explanation than an extended wait.
        if (attempt < tries && retryAfter <= 8_000) {
          const backoff = options.backoffMs * 2 ** attempt * (1 + random() * 0.25);
          await sleep(Math.max(backoff, retryAfter));
          continue;
        }
        const problem = limited ? QUOTA : describe(error);
        if (!interrupted) pause = { until: now() + Math.max(options.cooldownMs, retryAfter), problem };
        return fail(problem);
      }
    }
  }

  function flush(key: string): void {
    const timer = timers.get(key);
    if (timer) clearTimeout(timer);
    timers.delete(key);
    const waiting = pending.get(key) ?? [];
    pending.delete(key);
    for (let start = 0; start < waiting.length; start += options.batchSize) {
      const batch = waiting.slice(start, start + options.batchSize);
      // One request at a time keeps the per-minute count honest.
      chain = chain.then(() => send(batch)).catch(() => batch.forEach((item) => item.resolve({ id: item.packet.id, problem: 'The AI couldn’t answer this time.' })));
    }
  }

  return {
    reword: (packet, schema) =>
      new Promise<RewordResult>((resolve) => {
        const paused = pausedProblem();
        if (paused) return resolve({ id: packet.id, problem: paused });
        const key = JSON.stringify(schema);
        const waiting = pending.get(key) ?? [];
        waiting.push({ packet, schema, resolve });
        pending.set(key, waiting);
        if (waiting.length >= options.batchSize) flush(key);
        else if (!timers.has(key)) timers.set(key, setTimeout(() => flush(key), options.batchWindowMs));
      }),
    coolingDown: () => pausedProblem() !== undefined,
    requests: () => count,
  };
}
