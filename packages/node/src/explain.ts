import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { checkAnswer, explainAsk, type ExplainResult, type FactPacket } from '@codedna/shared';
import { AiDeclinedError, selectProvider, type AiProvider, type AiSettings, type RewordSchema } from './ai/provider.js';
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
}

interface CacheFile {
  version: 1;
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

/** The cache key: the packet's facts, its kind and the model. Changed code means changed facts. */
export function packetKey(packet: FactPacket, model: string): string {
  return createHash('sha256').update(JSON.stringify([packet.kind, model, packet.facts])).digest('hex').slice(0, 32);
}

async function readCache(path: string | undefined): Promise<CacheFile> {
  const empty: CacheFile = { version: 1, calls: 0, entries: {} };
  if (!path) return empty;
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as CacheFile;
    return value && value.version === 1 && typeof value.calls === 'number' && value.entries && typeof value.entries === 'object' ? value : empty;
  } catch {
    return empty;
  }
}

async function writeCache(path: string | undefined, cache: CacheFile): Promise<void> {
  if (!path) return;
  const keys = Object.keys(cache.entries);
  // Oldest out first when the cache grows past its size.
  if (keys.length > MAX_ENTRIES) for (const key of keys.sort((a, b) => cache.entries[a]!.at.localeCompare(cache.entries[b]!.at)).slice(0, keys.length - MAX_ENTRIES)) delete cache.entries[key];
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
export async function explain(packet: FactPacket, options: ExplainOptions): Promise<ExplainResult> {
  const { provider } = options;
  const key = packetKey(packet, provider.model);
  const cache = await readCache(options.cachePath);
  const hit = cache.entries[key];
  if (hit) return { text: hit.text, source: 'cache', model: hit.model, facts: packet.facts };
  if (cache.calls >= options.limit) return { source: 'template', text: packet.template, reason: `This project reached its limit of ${options.limit} AI answers, so CodeDNA's own wording is shown.` };

  cache.calls += 1;
  const result = await (options.queue ?? queueFor(provider)).reword({ id: key, facts: packet.facts, ask: explainAsk(packet) }, TEXT_SCHEMA);
  if ('problem' in result) {
    await writeCache(options.cachePath, cache).catch(() => undefined);
    return { source: 'template', text: packet.template, reason: result.problem };
  }
  const text = tidy(result.fields.text ?? '');
  const check = text ? checkAnswer(text, packet) : ({ ok: false, unknown: [] } as const);
  if (!check.ok) {
    await writeCache(options.cachePath, cache).catch(() => undefined);
    return { source: 'template', text: packet.template, reason: text ? `The AI answer named ${check.unknown.slice(0, 3).join(', ')}, which CodeDNA didn't find, so it was not shown.` : 'The AI gave no answer.' };
  }
  cache.entries[key] = { text, model: provider.model, at: new Date().toISOString() };
  await writeCache(options.cachePath, cache).catch(() => undefined);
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
