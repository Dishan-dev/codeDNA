import { readFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { explain, explainProviderFrom } from '@codedna/node';
import { AI_MODEL, aiPromptFor, brokenFacts, fileFacts, readAiAsk, readExplainAsk, validateQaReport, type ExplainResult, type QaReport, type RepoBundle } from '@codedna/shared';
import type { ExploreDecider, ExploreDecision } from './qa/explore-runner.js';

/**
 * The optional AI helper, on the learner's own machine with their own Anthropic API key. It is
 * off unless a key is set (and CODEDNA_AI isn't "off"). The page asks for consent and shows the
 * exact prompt before each request; nothing here runs without that.
 */
export interface AiStatus {
  enabled: boolean;
  model: string;
  /** Why it is off, in plain words. */
  reason?: string;
  /** AI wording (file summaries, broken-report causes): who it goes to, or why it is off. */
  wording?: { enabled: true; provider: string } | { enabled: false; reason: string };
}

export interface AiHelper {
  status: () => AiStatus;
  /** Answers one ask from the page. Returns `{ problem }` with a plain reason when it can't. */
  ask: (value: unknown) => Promise<{ text: string } | { problem: string }>;
  /** Rewords one packet of engine facts (a file card, a broken report); the template when it can't. */
  explain: (value: unknown) => Promise<ExplainResult | { problem: string }>;
}

/** Where explain() keeps its answers and reads the last test, for one project. */
export interface ExplainPlace {
  /** `<project>/.codedna/ai-cache.json`. */
  cachePath: string;
  /** `<project>/.codedna/qa-report.json`. */
  reportPath: string;
}

const DEFAULT_LIMIT = 200;

type Env = Record<string, string | undefined>;

export function aiStatusOf(env: Env): AiStatus {
  if (/^(?:off|0|false|no)$/i.test(env.CODEDNA_AI ?? '')) return { enabled: false, model: AI_MODEL, reason: 'The AI helper is turned off (CODEDNA_AI=off).' };
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) return { enabled: false, model: AI_MODEL, reason: 'Set ANTHROPIC_API_KEY before running “codedna” to turn on the AI helper. Everything else works without it.' };
  return { enabled: true, model: AI_MODEL };
}

/** A friendly reason for an API error, without echoing anything secret. */
export function aiProblem(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return 'Your Anthropic API key was refused. Check ANTHROPIC_API_KEY.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'Your Anthropic key can’t use this model.';
  if (error instanceof Anthropic.RateLimitError) return 'Too many requests right now. Wait a moment and try again.';
  if (error instanceof Anthropic.BadRequestError) return 'The AI service couldn’t take this request.';
  if (error instanceof Anthropic.APIConnectionError) return 'Couldn’t reach the AI service. Check your internet connection.';
  if (error instanceof Anthropic.APIError) return `The AI service had a problem (${error.status ?? 'no answer'}). Try again.`;
  return 'Something went wrong while asking the AI helper.';
}

/** The text of a reply, or a reason when the model declined or stopped early. */
export function replyText(message: Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>): { text: string } | { problem: string } {
  if (message.stop_reason === 'refusal') return { problem: 'The AI helper declined to answer this one.' };
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim();
  if (!text) return { problem: 'The AI helper gave no answer. Try again.' };
  return { text: message.stop_reason === 'max_tokens' ? `${text}…` : text };
}

/** AI wording for the status line: on with a provider, or off with the reason. */
function wordingOf(env: Env): NonNullable<AiStatus['wording']> {
  const chosen = explainProviderFrom(env, AI_MODEL);
  return 'problem' in chosen ? { enabled: false, reason: chosen.problem } : { enabled: true, provider: chosen.label };
}

async function readReport(path: string): Promise<QaReport | undefined> {
  try {
    const checked = validateQaReport(JSON.parse(await readFile(path, 'utf8')));
    return 'report' in checked ? checked.report : undefined;
  } catch {
    return undefined;
  }
}

export function createAiHelper(bundle: RepoBundle, env: Env = process.env, client?: Pick<Anthropic, 'beta'>, place?: ExplainPlace): AiHelper {
  let api = client;
  const limit = Math.max(0, Math.min(5_000, Number(env.CODEDNA_AI_LIMIT) || DEFAULT_LIMIT));
  return {
    status: () => ({ ...aiStatusOf(env), wording: wordingOf(env) }),
    explain: async (value) => {
      const ask = readExplainAsk(value);
      if (typeof ask === 'string') return { problem: ask };
      // The packet is built here, from what the engine and the last test found; the page only names it.
      let packet;
      if (ask.kind === 'file-summary') packet = fileFacts(ask.path, bundle.features, bundle.fileRoles?.find((role) => role.path === ask.path));
      else {
        const report = place ? await readReport(place.reportPath) : undefined;
        const check = report?.suites.flatMap((suite) => suite.checks).find((item) => item.id === ask.checkId && item.status === 'failed');
        const feature = check?.featureId ? bundle.features.find((item) => item.id === check.featureId) : undefined;
        if (check && feature) packet = brokenFacts(check, feature, check.detail ?? `“${feature.title}” broke.`);
      }
      if (!packet) return { problem: 'CodeDNA has no facts for that here.' };
      const chosen = explainProviderFrom(env, AI_MODEL);
      if ('problem' in chosen) return { source: 'template', text: packet.template, reason: chosen.problem };
      const provider = chosen.provider.kind === 'anthropic' && api ? { ...chosen.provider, client: api } : chosen.provider;
      return explain(packet, { provider, limit, ...(place ? { cachePath: place.cachePath } : {}) });
    },
    ask: async (value) => {
      const status = aiStatusOf(env);
      if (!status.enabled) return { problem: status.reason! };
      const ask = readAiAsk(value);
      if (typeof ask === 'string') return { problem: ask };
      const prompt = aiPromptFor(bundle, ask);
      if ('problem' in prompt) return prompt;
      api ??= new Anthropic();
      try {
        const message = await api.beta.messages.create({
          model: AI_MODEL,
          max_tokens: 8000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          // Beginner explanations are short; low effort keeps them quick.
          output_config: { effort: 'low' },
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
        });
        return replyText(message);
      } catch (error) {
        return { problem: aiProblem(error) };
      }
    },
  };
}

const EXPLORE_SYSTEM = [
  'You are a careful QA tester exploring a web app in a real browser to find bugs: crashes, server errors, forms that accept bad data, missing error messages, dead ends.',
  'You see only the page’s visible text and its numbered controls. Pick ONE next step: click a control, fill a field with a test value, or say done.',
  'Prefer steps a plain checklist would miss: odd but realistic values (empty, very long, negative numbers, wrong formats, emoji), unusual orders, going back and repeating.',
  'Use made-up test data only (like qa@example.test); never real personal data. Never try to delete, pay, transfer money or sign out.',
  'Say done when the page has nothing new worth trying. Keep the reason to one short sentence about what you expect to learn.',
].join(' ');

const DECISION_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['click', 'fill', 'done'] },
    element: { type: 'integer', description: 'The id of the control, or -1 when done.' },
    value: { type: 'string', description: 'The text to type when filling; empty otherwise.' },
    reason: { type: 'string' },
  },
  required: ['action', 'element', 'value', 'reason'],
  additionalProperties: false,
} as const;

/** The AI explorer's decider: Claude reads the page snapshot (never code) and picks one step. */
export function createExploreDecider(env: Env = process.env, client?: Pick<Anthropic, 'beta'>): ExploreDecider | { problem: string } {
  const status = aiStatusOf(env);
  if (!status.enabled) return { problem: status.reason! };
  const api = client ?? new Anthropic();
  return {
    decide: async (snapshot, history) => {
      try {
        const message = await api.beta.messages.create({
          model: AI_MODEL,
          max_tokens: 8000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'low', format: { type: 'json_schema', schema: DECISION_SCHEMA } },
          system: EXPLORE_SYSTEM,
          messages: [{ role: 'user', content: `Steps so far on this page:\n${history.length ? history.map((line, index) => `${index + 1}. ${line}`).join('\n') : '(none yet)'}\n\nThe page now:\n${JSON.stringify(snapshot)}` }],
        });
        const reply = replyText(message);
        if ('problem' in reply) return reply;
        const parsed = JSON.parse(reply.text) as Partial<ExploreDecision>;
        if ((parsed.action !== 'click' && parsed.action !== 'fill' && parsed.action !== 'done') || typeof parsed.element !== 'number') return { problem: 'The AI gave an answer CodeDNA couldn’t use.' };
        return { action: parsed.action, element: parsed.element, value: typeof parsed.value === 'string' ? parsed.value : '', reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 300) : '' };
      } catch (error) {
        return { problem: error instanceof SyntaxError ? 'The AI gave an answer CodeDNA couldn’t read.' : aiProblem(error) };
      }
    },
  };
}
