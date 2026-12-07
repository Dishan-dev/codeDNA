import type { CodeRef, Feature } from './analysis.js';
import type { LearningPlan } from './learning.js';

/**
 * The optional AI helper. It is off by default and runs only through the local CLI with the
 * learner's own Anthropic API key. The page and the CLI build the prompt with this same function,
 * so the consent dialog shows exactly the text that leaves the machine, nothing more.
 */
export type AiAsk =
  /** A friendlier explanation of one story step. */
  | { kind: 'explain-step'; featureId: string; stepId: string }
  /** Feedback on the learner's own description of a feature. */
  | { kind: 'explain-back'; featureId: string; text: string }
  /** A beginner explanation of one line of code. */
  | { kind: 'ask-line'; path: string; line: number; question?: string };

export interface AiPrompt {
  system: string;
  user: string;
  /** The code that is sent, for the consent dialog. */
  code: CodeRef[];
}

export const AI_MAX_TEXT = 2_000;
/** The model the helper uses. */
export const AI_MODEL = 'claude-opus-5-5';

const SYSTEM = [
  'You are CodeDNA’s helper for beginners learning how a real web app works from its own code.',
  'Write in plain, friendly English for someone who has just started programming. Short sentences. No jargon without a one-line explanation.',
  'Only talk about the code you are given. If something isn’t visible in it, say you can’t see it rather than guessing.',
  'Keep answers under 160 words unless asked for more. Use at most one short code snippet, and only from the code given.',
].join(' ');

/** Checks an ask from the page: shape and sizes. Returns a reason when it's not usable. */
export function readAiAsk(value: unknown): AiAsk | string {
  if (!value || typeof value !== 'object') return 'Send what to ask.';
  const ask = value as Partial<Record<string, unknown>>;
  const id = (key: string) => typeof ask[key] === 'string' && (ask[key] as string).length > 0 && (ask[key] as string).length <= 500;
  switch (ask.kind) {
    case 'explain-step':
      return id('featureId') && id('stepId') ? { kind: 'explain-step', featureId: ask.featureId as string, stepId: ask.stepId as string } : 'Say which step to explain.';
    case 'explain-back':
      if (!id('featureId')) return 'Say which feature you explained.';
      if (typeof ask.text !== 'string' || !ask.text.trim()) return 'Write your explanation first.';
      if (ask.text.length > AI_MAX_TEXT) return `Keep it under ${AI_MAX_TEXT} characters.`;
      return { kind: 'explain-back', featureId: ask.featureId as string, text: ask.text };
    case 'ask-line': {
      if (!id('path') || typeof ask.line !== 'number' || !Number.isInteger(ask.line) || ask.line < 1) return 'Say which line to explain.';
      if (ask.question !== undefined && (typeof ask.question !== 'string' || ask.question.length > 500)) return 'Keep the question under 500 characters.';
      return { kind: 'ask-line', path: ask.path as string, line: ask.line, ...(typeof ask.question === 'string' && ask.question.trim() ? { question: ask.question.trim() } : {}) };
    }
    default:
      return 'Unknown kind of question.';
  }
}

const block = (code: CodeRef) => `File: ${code.path} (lines ${code.startLine}–${code.endLine})\n\`\`\`\n${code.excerpt ?? ''}\n\`\`\``;

/** Every excerpt CodeDNA already shows for a file, smallest first: only these can be sent. */
export function excerptsOf(bundle: { features: readonly Feature[]; plan: Pick<LearningPlan, 'conceptUses'> }, path: string): CodeRef[] {
  const refs: CodeRef[] = [];
  for (const feature of bundle.features) {
    if (feature.entry.path === path) refs.push(feature.entry);
    for (const step of feature.steps) if (step.code.path === path) refs.push(step.code);
    for (const rule of feature.rules ?? []) if (rule.code.path === path) refs.push(rule.code);
  }
  for (const use of bundle.plan.conceptUses) if (use.code.path === path) refs.push(use.code);
  return refs.filter((ref) => ref.excerpt).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
}

/** The exact prompt for an ask, built only from what the bundle already shows. */
export function aiPromptFor(bundle: { features: readonly Feature[]; plan: Pick<LearningPlan, 'conceptUses'> }, ask: AiAsk): AiPrompt | { problem: string } {
  if (ask.kind === 'ask-line') {
    // The widest excerpt that contains the line, so the answer has some context.
    const around = excerptsOf(bundle, ask.path).filter((ref) => ref.startLine <= ask.line && ref.endLine >= ask.line);
    const code = around[around.length - 1];
    if (!code) return { problem: 'CodeDNA doesn’t show that line, so it can’t be asked about.' };
    const line = code.excerpt!.split('\n')[ask.line - code.startLine] ?? '';
    return {
      system: SYSTEM,
      user: `${block(code)}\n\nExplain line ${ask.line} for a beginner:\n${line.trim()}\n\nWhat does it do, and why is it there?${ask.question ? `\n\nTheir question: ${ask.question}` : ''}`,
      code: [code],
    };
  }
  const feature = bundle.features.find((item) => item.id === ask.featureId);
  if (!feature) return { problem: 'That feature isn’t in this project.' };
  if (ask.kind === 'explain-step') {
    const index = feature.steps.findIndex((step) => step.id === ask.stepId);
    const step = feature.steps[index];
    if (!step) return { problem: 'That step isn’t in this feature.' };
    const before = feature.steps[index - 1];
    return {
      system: SYSTEM,
      user: [
        `The app feature is “${feature.title}”${feature.page ? ` on the page ${feature.page}` : ''}.`,
        `This is step ${index + 1} of ${feature.steps.length}: “${step.title}”.`,
        `CodeDNA’s short caption: ${step.plain}`,
        before ? `The step before was: “${before.title}”.` : 'This is the first step.',
        '',
        block(step.code),
        '',
        `Explain this step again in a friendlier way, with an everyday comparison. Point at line ${step.code.highlightLine}.`,
      ].join('\n'),
      code: [step.code],
    };
  }
  // explain-back: the learner's words and the traced steps (titles only, plus the entry code).
  const steps = feature.steps.filter((step) => step.confidence !== 'gap').slice(0, 24).map((step, index) => `${index + 1}. ${step.title}`);
  return {
    system: SYSTEM,
    user: [
      `A learner described the feature “${feature.title}” in their own words. Here is what the code really does, step by step:`,
      ...steps,
      '',
      block(feature.entry),
      '',
      'Their description:',
      `"""${ask.text.trim()}"""`,
      '',
      'Reply with: one thing they got right, the most important thing they missed or got wrong (point at a step number), and one question that would make them look at the code again. Be warm and specific.',
    ].join('\n'),
    code: [feature.entry],
  };
}
