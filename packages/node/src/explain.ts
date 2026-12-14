import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { checkAnswer, explainAsk, readFlowTitleWording, readPartWording, redactFactPacket, redactSecrets, validFailureWording, type ExplainResult, type FactPacket } from '@codedna/shared';
import { AiDeclinedError, REWORD_PROMPT_VERSION, selectProvider, type AiProvider, type AiSettings, type RewordSchema } from './ai/provider.js';
import { createRewordQueue, defaultQueueOptions, type RewordQueue } from './ai/queue.js';
import { geminiProblem } from './gemini.js';

/**
 * explain(): turn one packet of engine facts into plain words through an AiProvider (Gemini,
 * Anthropic, or a local model through Ollama), cached per packet so each repo is paid for once
 * until its code changes, capped per repo, and checked: an answer naming a file, route or field
 * the packet doesn't hold is thrown away for the template text. Never sees whole files.
 */

export interface ExplainOptions {
  provider: AiProvider;
  /** The shared queue for this provider (rate limit, batching, backoff); one is made when left out. */
  queue?: RewordQueue;
  /** Where answers are kept, e.g. `<project>/.codedna/ai-cache.json`. */
  cachePath?: string;
  /** Most model calls for this repo; templates after that. */
  limit: number;
  /** The project's git commit (or content revision), so answers are kept per version of the code. */
  commit?: string;
}

interface CacheFile {
  version: 2;
  calls: number;
  entries: Record<string, { text: string; model: string; at: string }>;
}

const MAX_ENTRIES = 2_000;
const TEXT_SCHEMA: RewordSchema = { fields: { text: { description: 'The plain-words answer.', maxLength: 900 } } };

/** Which provider and model to use, from the environment and settings; a plain reason when AI can't run here. */
export function explainProviderFrom(values: Record<string, string | undefined>, settings: AiSettings = {}, inject: { fetch?: typeof fetch; anthropic?: Pick<Anthropic, 'beta'> } = {}): { provider: AiProvider; label: string } | { problem: string } {
  const chosen = selectProvider(values, settings, inject);
  return 'problem' in chosen ? chosen : { provider: chosen.provider, label: chosen.provider.label };
}

/**
 * The cache key: the commit, the prompt version and a hash of the packet (its kind, facts and the
 * model). A new commit, a changed prompt or changed facts each mean a new answer.
 */
export function packetKey(packet: FactPacket, model: string, commit = ''): string {
  const packetHash = createHash('sha256').update(JSON.stringify([packet.kind, model, packet.facts, packet.context])).digest('hex');
  return createHash('sha256').update(JSON.stringify([commit, REWORD_PROMPT_VERSION, packetHash])).digest('hex').slice(0, 32);
}

/** The git commit a folder is at, or undefined outside git. Never throws. */
export function commitOf(root: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', ['rev-parse', 'HEAD'], { cwd: root, timeout: 5_000, windowsHide: true }, (error, stdout) => resolve(!error && /^[0-9a-f]{40,64}\s*$/.test(stdout) ? stdout.trim() : undefined));
  });
}

/**
 * Each cache file is read once and kept in memory; writes go out one after another, so answers
 * that arrive together (one batch) never overwrite each other.
 */
const stores = new Map<string, { cache: Promise<CacheFile>; writing: Promise<void> }>();
const memory = new Map<string, CacheFile>();

function storeFor(path: string | undefined) {
  if (!path) {
    // No file: keep answers for this process only.
    let cache = memory.get('');
    if (!cache) memory.set('', (cache = { version: 2, calls: 0, entries: {} }));
    return { cache: Promise.resolve(cache), save: async () => trimCache(cache) };
  }
  let store = stores.get(path);
  if (!store) stores.set(path, (store = { cache: readCache(path), writing: Promise.resolve() }));
  const current = store;
  return {
    cache: current.cache,
    save: () => (current.writing = current.writing.then(async () => writeCache(path, await current.cache)).catch(() => undefined)),
  };
}

/** Forget cache files read so far (tests, or a project folder that changed under us). */
export function resetExplainCache(): void {
  stores.clear();
  memory.clear();
  inflight.clear();
}

async function readCache(path: string): Promise<CacheFile> {
  const empty: CacheFile = { version: 2, calls: 0, entries: {} };
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as CacheFile;
    // Version 1 files used other keys; starting fresh is cheaper than keeping answers no key reaches.
    return value && value.version === 2 && typeof value.calls === 'number' && value.entries && typeof value.entries === 'object' ? value : empty;
  } catch {
    return empty;
  }
}

function trimCache(cache: CacheFile): void {
  const keys = Object.keys(cache.entries);
  // Oldest out first when the cache grows past its size.
  if (keys.length > MAX_ENTRIES) for (const key of keys.sort((a, b) => cache.entries[a]!.at.localeCompare(cache.entries[b]!.at)).slice(0, keys.length - MAX_ENTRIES)) delete cache.entries[key];
}

async function writeCache(path: string, cache: CacheFile): Promise<void> {
  trimCache(cache);
  await mkdir(dirname(path), { recursive: true });
  // The .codedna folder is the project's own; keep it out of git like the QA reports.
  await writeFile(`${dirname(path)}/.gitignore`, '*\n', { flag: 'wx' }).catch(() => undefined);
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(cache), 'utf8');
  await rename(temp, path);
}

/** A queue for one provider, made once and shared by every explain() call that uses it. */
const queues = new WeakMap<AiProvider, RewordQueue>();
export function queueFor(provider: AiProvider, env: Record<string, string | undefined> = process.env): RewordQueue {
  let queue = queues.get(provider);
  if (!queue) queues.set(provider, (queue = createRewordQueue(provider, defaultQueueOptions(provider.kind, env), explainProblem)));
  return queue;
}

/** Tidy a model's answer: plain text, no markdown, a sensible length. */
function tidy(text: string): string {
  return text
    .replace(/^\s*#+\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900);
}

/**
 * Explain one packet. Cached answers cost nothing; a new one is only asked for when the cache
 * misses and the repo is under its limit, and only shown when it passes the output check.
 */
/** Packets being asked for right now: a second ask for the same packet waits for the first. */
const inflight = new Map<string, Promise<ExplainResult>>();

export function explain(raw: FactPacket, options: ExplainOptions): Promise<ExplainResult> {
  const packet = redactFactPacket(raw);
  const key = packetKey(packet, `${options.provider.kind}:${options.provider.model}`, options.commit);
  const flight = `${options.cachePath ?? ''}|${key}`;
  let answer = inflight.get(flight);
  if (!answer) {
    answer = explainOnce(packet, options, key).finally(() => inflight.delete(flight));
    inflight.set(flight, answer);
  }
  return answer;
}

function wordingProblem(text: string, packet: FactPacket): string | undefined {
  if (!text) return 'The AI gave no answer.';
  if (redactSecrets(text) !== text || !checkAnswer(text, packet).ok) return 'The AI named something CodeDNA couldn’t find in the traced facts.';
  if (packet.kind === 'part-wording' && !readPartWording(text)) return 'The part name and summary were incomplete.';
  if (packet.kind === 'flow-title' && !readFlowTitleWording(text)) return 'The AI did not write a short action name.';
  if (packet.kind === 'broken-cause' && !validFailureWording(text, packet.facts)) return 'The AI wording did not stay within the recorded observation.';
  if (packet.kind === 'explain-back' || packet.kind === 'explain-flow') {
    const numbers = Array.isArray(packet.facts.steps) ? new Set(packet.facts.steps.map((step: { number?: unknown }) => step.number)) : new Set();
    const cited = new Set([...text.matchAll(/\bstep\s+#?(\d+)\b/gi)].map((match) => Number(match[1])));
    const required = packet.kind === 'explain-flow' ? Math.min(2, numbers.size) : 1;
    if (!cited.size || cited.size < required || [...cited].some((number) => !numbers.has(number))) return 'The AI answer did not point to the traced steps.';
    if (packet.kind === 'explain-flow' && packet.facts.partial === true && !/\b(?:partial|incomplete|unclear|could(?: not|n[’']t)|can(?:not|[’']t))\b/i.test(text)) {
      return 'The AI answer did not mention the incomplete trace.';
    }
  }
  if ((packet.facts.confidence === 'gap' || packet.facts.nearby === true) && !/\b(?:unknown|unclear|nearby|can(?:not|[’']t)|could(?: not|n[’']t))\b/i.test(text)) {
    return 'The AI answer sounded more certain than the traced facts.';
  }
  return undefined;
}

async function explainOnce(packet: FactPacket, options: ExplainOptions, key: string): Promise<ExplainResult> {
  const { provider } = options;
  if (((packet.kind === 'explain-back' || packet.kind === 'explain-flow') && Array.isArray(packet.facts.steps) && !packet.facts.steps.length) ||
      (packet.kind === 'ask-line' && !packet.facts.action && !packet.facts.rule && !packet.facts.concept)) {
    return { source: 'template', text: packet.template, reason: 'There is no traced action to send for this question.' };
  }
  const store = storeFor(options.cachePath);
  const cache = await store.cache;
  const hit = cache.entries[key];
  if (hit && typeof hit.text === 'string' && !wordingProblem(hit.text, packet)) return { text: hit.text, source: 'cache', model: hit.model, facts: packet.facts };
  if (cache.calls >= options.limit) return { source: 'template', text: packet.template, reason: `This project reached its limit of ${options.limit} AI answers, so CodeDNA's own wording is shown.` };

  cache.calls += 1;
  void store.save();
  const result = await (options.queue ?? queueFor(provider)).reword({ id: key, ask: explainAsk(packet), facts: packet.facts, ...(packet.context !== undefined ? { context: packet.context } : {}) }, TEXT_SCHEMA);
  if ('problem' in result) return { source: 'template', text: packet.template, reason: result.problem };
  const raw = tidy(result.fields.text ?? '');
  const text = packet.kind === 'flow-title' ? readFlowTitleWording(raw) : raw;
  if (text === undefined) return { source: 'template', text: packet.template, reason: 'The AI did not write a short action name.' };
  const problem = wordingProblem(text, packet);
  if (problem) return { source: 'template', text: packet.template, reason: problem };
  cache.entries[key] = { text, model: provider.model, at: new Date().toISOString() };
  await store.save();
  return { text, source: 'ai', model: provider.model, facts: packet.facts };
}

/** A plain reason for a failed call, without echoing anything secret. */
export function explainProblem(error: unknown): string {
  const gemini = geminiProblem(error);
  if (gemini) return gemini;
  if (error instanceof AiDeclinedError) return 'The AI declined to answer this one.';
  if (error instanceof SyntaxError) return 'The AI gave an answer CodeDNA couldn’t read.';
  if (error instanceof Anthropic.AuthenticationError) return 'Your Anthropic API key was refused. Check ANTHROPIC_API_KEY.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'Your Anthropic key can’t use this model.';
  if (error instanceof Anthropic.NotFoundError) return 'That model wasn’t found. Check CODEDNA_AI_MODEL.';
  if (error instanceof Anthropic.RateLimitError) return 'Too many AI requests right now. Try again in a moment.';
  if (error instanceof Anthropic.APIConnectionError) return 'Couldn’t reach the AI service.';
  if (error instanceof Anthropic.APIError) return `The AI service had a problem (${error.status ?? 'no answer'}).`;
  if (error instanceof Error && /Ollama|ECONNREFUSED|fetch failed/i.test(error.message)) return 'Ollama on this computer didn’t answer. Is it running (“ollama serve”)?';
  return 'The AI couldn’t answer this time.';
}
