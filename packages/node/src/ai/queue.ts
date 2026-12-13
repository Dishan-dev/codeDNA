import type { AiProvider, RewordPacket, RewordResult, RewordSchema } from './provider.js';

/**
 * Keeps a free-tier key safe: packets wait a moment and go out together in one request, requests
 * stay under a per-minute limit, a 429 waits and tries again with growing pauses, and every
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
  /** Tries after the first when the provider says "too many requests". */
  maxRetries: number;
  /** First pause after a 429, in ms; doubles each try. */
  backoffMs: number;
  /** Longest one request may take, in ms. */
  timeoutMs: number;
  /** After retries run out on 429s, how long to stop asking at all, in ms. */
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
    timeoutMs: number(env.CODEDNA_AI_TIMEOUT_MS, 1_000, 300_000) ?? 45_000,
    cooldownMs: 60_000,
  };
}

/** True for "too many requests" from any provider: an HTTP 429 on the error. */
export function isRateLimited(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { status?: unknown }).status === 429;
}

/** Matches a reply's results back to the packets by id; a packet without an answer gets a problem. */
export function matchResults(raw: unknown, packets: readonly RewordPacket[], schema: RewordSchema): RewordResult[] {
  const results = raw && typeof raw === 'object' && Array.isArray((raw as { results?: unknown }).results) ? ((raw as { results: unknown[] }).results as Record<string, unknown>[]) : [];
  return packets.map((packet) => {
    const found = results.find((item) => item && typeof item === 'object' && item.id === packet.id) ?? (packets.length === 1 && results.length === 1 ? results[0] : undefined);
    if (!found) return { id: packet.id, problem: 'The AI gave no answer for this one.' };
    const fields: Record<string, string> = {};
    for (const name of Object.keys(schema.fields)) if (typeof found[name] === 'string') fields[name] = found[name] as string;
    return { id: packet.id, fields };
  });
}

interface Waiting {
  packet: RewordPacket;
  schema: RewordSchema;
  resolve: (result: RewordResult) => void;
}

export interface RewordQueue {
  /** Rewords one packet; resolves with its fields or a plain problem, never rejects. */
  reword: (packet: RewordPacket, schema: RewordSchema) => Promise<RewordResult>;
  /** True while CodeDNA has stopped asking after the provider's limit was reached. */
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
  let coolUntil = 0;
  let count = 0;
  let chain: Promise<void> = Promise.resolve();

  const QUOTA = 'The AI’s free limit was reached, so CodeDNA’s own wording is shown for now.';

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
    const packets = batch.map((item) => item.packet);
    const schema = batch[0]!.schema;
    const finish = (results: RewordResult[]) => batch.forEach((item, index) => item.resolve(results[index]!));
    const fail = (problem: string) => finish(packets.map((packet) => ({ id: packet.id, problem })));
    for (let attempt = 0; ; attempt += 1) {
      if (now() < coolUntil) return fail(QUOTA);
      await slot();
      count += 1;
      try {
        const reply = await provider.reword(packets, schema, { timeoutMs: options.timeoutMs });
        return finish(matchResults(reply.raw, packets, schema));
      } catch (error) {
        if (isRateLimited(error) && attempt < options.maxRetries) {
          await sleep(options.backoffMs * 2 ** attempt * (1 + random() * 0.25));
          continue;
        }
        if (isRateLimited(error)) {
          coolUntil = now() + options.cooldownMs;
          return fail(QUOTA);
        }
        return fail(describe(error));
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
        if (now() < coolUntil) return resolve({ id: packet.id, problem: QUOTA });
        const key = JSON.stringify(schema);
        const waiting = pending.get(key) ?? [];
        waiting.push({ packet, schema, resolve });
        pending.set(key, waiting);
        if (waiting.length >= options.batchSize) flush(key);
        else if (!timers.has(key)) timers.set(key, setTimeout(() => flush(key), options.batchWindowMs));
      }),
    coolingDown: () => now() < coolUntil,
    requests: () => count,
  };
}
