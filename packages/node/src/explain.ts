import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { checkAnswer, explainPrompt, type ExplainResult, type FactPacket } from '@codedna/shared';
import { callGemini, chosenProvider, geminiDeclined, geminiKeyFrom, geminiModelFrom, geminiProblem } from './gemini.js';

/**
 * explain(): turn one packet of engine facts into plain words with a small model. Provider-neutral
 * (Anthropic's API, Google's Gemini API, or a local model through Ollama), cached per packet so each repo is paid for
 * once until its code changes, capped per repo, and checked: an answer naming a file, route or
 * field the packet doesn't hold is thrown away for the template text. Never sees whole files.
 */

export type ExplainProvider =
  | { kind: 'anthropic'; model: string; client?: Pick<Anthropic, 'beta'> }
  | { kind: 'gemini'; model: string; apiKey: string; fetch?: typeof fetch }
  | { kind: 'ollama'; model: string; host: string; fetch?: typeof fetch };

export interface ExplainOptions {
  provider: ExplainProvider;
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
const env = (name: string, values: Record<string, string | undefined>) => values[name]?.trim() || undefined;

/** Which provider and model to use, from the environment. Undefined when AI can't run here. */
export function explainProviderFrom(values: Record<string, string | undefined>, defaultModel: string): { provider: ExplainProvider; label: string } | { problem: string } {
  if (/^(?:off|0|false|no)$/i.test(values.CODEDNA_AI ?? '')) return { problem: 'AI wording is turned off (CODEDNA_AI=off).' };
  const kind = chosenProvider(values);
  if (kind === 'ollama') {
    const model = env('CODEDNA_OLLAMA_MODEL', values) ?? 'llama3.2';
    const host = (env('OLLAMA_HOST', values) ?? 'http://localhost:11434').replace(/\/+$/, '');
    if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return { problem: 'OLLAMA_HOST must be on this computer (localhost), so nothing leaves it.' };
    return { provider: { kind: 'ollama', model, host }, label: `Ollama on this computer (${model})` };
  }
  if (kind === 'gemini') {
    const apiKey = geminiKeyFrom(values);
    if (!apiKey) return { problem: 'Set GEMINI_API_KEY before running “codedna” to use Gemini.' };
    const model = geminiModelFrom(values);
    return { provider: { kind: 'gemini', model, apiKey }, label: `Google Gemini (${model})` };
  }
  if (!values.ANTHROPIC_API_KEY && !values.ANTHROPIC_AUTH_TOKEN) return { problem: 'Set ANTHROPIC_API_KEY or GEMINI_API_KEY, or CODEDNA_AI_PROVIDER=ollama for a model on this computer, before running “codedna”.' };
  const model = env('CODEDNA_AI_MODEL', values) ?? defaultModel;
  return { provider: { kind: 'anthropic', model }, label: `Anthropic (${model})` };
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

/** Models that take server-side fallbacks on a refusal; the small ones don't. */
const takesFallbacks = (model: string) => /^claude-(?:opus|sonnet|fable)-/.test(model);

async function callModel(provider: ExplainProvider, packet: FactPacket): Promise<string> {
  const prompt = explainPrompt(packet);
  if (provider.kind === 'ollama') {
    const response = await (provider.fetch ?? fetch)(`${provider.host}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: provider.model, stream: false, options: { temperature: 0.2 }, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Ollama answered ${response.status}.`);
    const body = (await response.json()) as { message?: { content?: unknown } };
    return typeof body.message?.content === 'string' ? body.message.content : '';
  }
  if (provider.kind === 'gemini') {
    const reply = await callGemini({ apiKey: provider.apiKey, model: provider.model, system: prompt.system, user: prompt.user, maxOutputTokens: 2_000, ...(provider.fetch ? { fetch: provider.fetch } : {}) });
    if (geminiDeclined(reply.finishReason)) throw new Error('The model declined.');
    return reply.text;
  }
  const client = provider.client ?? new Anthropic();
  const message = await client.beta.messages.create({
    model: provider.model,
    max_tokens: 2_000,
    // Short rewording: low effort keeps it quick and cheap.
    output_config: { effort: 'low' },
    ...(takesFallbacks(provider.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
  });
  if (message.stop_reason === 'refusal') throw new Error('The model declined.');
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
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
  let text: string;
  try {
    text = tidy(await callModel(provider, packet));
  } catch (error) {
    await writeCache(options.cachePath, cache).catch(() => undefined);
    return { source: 'template', text: packet.template, reason: explainProblem(error) };
  }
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
  if (error instanceof Anthropic.AuthenticationError) return 'Your Anthropic API key was refused. Check ANTHROPIC_API_KEY.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'Your Anthropic key can’t use this model.';
  if (error instanceof Anthropic.NotFoundError) return 'That model wasn’t found. Check CODEDNA_AI_MODEL.';
  if (error instanceof Anthropic.RateLimitError) return 'Too many AI requests right now. Try again in a moment.';
  if (error instanceof Anthropic.APIConnectionError) return 'Couldn’t reach the AI service.';
  if (error instanceof Anthropic.APIError) return `The AI service had a problem (${error.status ?? 'no answer'}).`;
  if (error instanceof Error && /Ollama|ECONNREFUSED|fetch failed/i.test(error.message)) return 'Ollama on this computer didn’t answer. Is it running (“ollama serve”)?';
  if (error instanceof Error && /declined/.test(error.message)) return 'The AI declined to answer this one.';
  return 'The AI couldn’t answer this time.';
}
