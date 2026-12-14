import type { CodeRef, Feature } from './analysis.js';
import { explainPrompt, redactFactPacket, stepWordingFacts, type ExplainResult, type FactPacket } from './explain.js';
import type { LearningPlan } from './learning.js';
import { ruleText } from './qa-plan.js';

/**
 * The AI tutor uses the same traced facts for its consent preview and provider request.
 */
export type AiAsk =
  /** A friendlier explanation of one story step. */
  | { kind: 'explain-step'; featureId: string; stepId: string }
  /** Connect the main traced steps into a beginner-friendly explanation. */
  | { kind: 'explain-flow'; featureId: string }
  /** Feedback on the learner's own description of a feature. */
  | { kind: 'explain-back'; featureId: string; text: string }
  /** A beginner explanation of one line of code. */
  | { kind: 'ask-line'; path: string; line: number; question?: string };

export interface AiPrompt {
  system: string;
  user: string;
  packet: FactPacket;
}

export type AiAskResult = { text: string; source?: 'ai' | 'cache' | 'template'; reason?: string; reference?: { file: string; line: number } } | { problem: string };

/** Show the answer and the source location of its first cited step. */
export function aiAnswerOf(answer: ExplainResult): Exclude<AiAskResult, { problem: string }> {
  if (answer.source === 'template') return { text: answer.text, source: answer.source, reason: answer.reason };
  const cited = answer.text.match(/\bstep\s+#?(\d+)\b/i)?.[1];
  const facts = Array.isArray(answer.facts.steps)
    ? (answer.facts.steps as Record<string, unknown>[]).find((step) => step.number === Number(cited))
    : answer.facts;
  const reference = typeof facts?.file === 'string' && typeof facts.line === 'number' ? { file: facts.file, line: facts.line } : undefined;
  return { text: answer.text, source: answer.source, ...(reference ? { reference } : {}) };
}

export const AI_MAX_TEXT = 2_000;
/** The model the helper uses. */
export const AI_MODEL = 'claude-opus-5-5';

/** Checks an ask from the page: shape and sizes. Returns a reason when it's not usable. */
export function readAiAsk(value: unknown): AiAsk | string {
  if (!value || typeof value !== 'object') return 'Send what to ask.';
  const ask = value as Partial<Record<string, unknown>>;
  const id = (key: string) => typeof ask[key] === 'string' && (ask[key] as string).length > 0 && (ask[key] as string).length <= 500;
  switch (ask.kind) {
    case 'explain-step':
      return id('featureId') && id('stepId') ? { kind: 'explain-step', featureId: ask.featureId as string, stepId: ask.stepId as string } : 'Say which step to explain.';
    case 'explain-flow':
      return id('featureId') ? { kind: 'explain-flow', featureId: ask.featureId as string } : 'Say which flow to explain.';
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

/** Source ranges already shown for a file. Used to locate a traced fact around the requested line. */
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

type TutorBundle = { features: readonly Feature[]; plan: Pick<LearningPlan, 'conceptUses'> };
const location = (code: CodeRef) => ({ file: code.path, line: code.highlightLine });
const onLine = (code: CodeRef, line: number) => code.highlightLine <= line && line <= (code.highlightEndLine ?? code.highlightLine);

/** Pick the trigger, a check, a handoff or effect, and an observable outcome, in trace order. */
export function flowOverview(feature: Feature) {
  const traced = feature.steps.flatMap((step, index) => step.confidence === 'gap' ? [] : [{ step, number: index + 1 }]);
  const effects = feature.effects.filter(({ confidence }) => confidence !== 'gap');
  const handoff = effects.find(({ kind }) => kind === 'db-write') ?? effects.find(({ kind }) => kind === 'api-call' || kind === 'db-read');
  const outcome = traced.filter(({ step }) => step.stage === 'response' || step.stage === 'screen');
  const selected = new Set([
    traced[0],
    traced.find(({ step }) => step.stage === 'check'),
    traced.find(({ step }) => handoff?.stepId === step.id) ?? traced.find(({ step }) => ['request', 'server', 'database', 'external'].includes(step.stage)),
    outcome.filter(({ step }) => !step.when?.length).at(-1) ?? outcome.at(-1) ?? traced.at(-1),
  ]);
  return {
    steps: traced.filter((item) => selected.has(item)).map(({ step, number }) => {
      const { action, stage, confidence, condition, fields } = stepWordingFacts(step).facts;
      const effectsHere = effects.filter(({ stepId }) => stepId === step.id).slice(0, 3).map(({ kind, label }) => ({ kind, label: label.slice(0, 100) }));
      return {
        number, action: String(action), stage, confidence, ...location(step.code),
        ...(condition ? { condition } : {}),
        ...(fields ? { fields } : {}),
        ...(effectsHere.length ? { effects: effectsHere } : {}),
        ...(step.when?.length ? { conditional: true } : {}),
      };
    }),
    partial: feature.partial || traced.length !== feature.steps.length,
  };
}

function tutorFacts(bundle: TutorBundle, ask: AiAsk): FactPacket | { problem: string } {
  if (ask.kind === 'ask-line') {
    const covers = (code: CodeRef) => code.path === ask.path && code.startLine <= ask.line && ask.line <= code.endLine;
    const step = bundle.features.flatMap((feature) => feature.steps.filter((item) => covers(item.code)))
      .sort((a, b) => Number(onLine(b.code, ask.line)) - Number(onLine(a.code, ask.line)) || Math.abs(a.code.highlightLine - ask.line) - Math.abs(b.code.highlightLine - ask.line))[0];
    const rule = bundle.features.flatMap((feature) => feature.rules ?? []).find((item) => covers(item.code) && onLine(item.code, ask.line));
    const concept = bundle.plan.conceptUses.find((item) => covers(item.code) && onLine(item.code, ask.line));
    let evidence: Pick<FactPacket, 'facts' | 'names' | 'template'> | undefined;
    if (step && onLine(step.code, ask.line)) evidence = stepWordingFacts(step);
    else if (rule) evidence = { facts: { ...location(rule.code), rule: ruleText(rule) }, names: [rule.code.path, ...(rule.field ? [rule.field] : [])], template: `This rule says ${ruleText(rule)}.` };
    else if (concept) evidence = { facts: { ...location(concept.code), concept: concept.conceptId }, names: [concept.code.path], template: `CodeDNA traced an example of ${concept.conceptId.replaceAll('-', ' ')} here.` };
    else if (step) {
      const nearby = stepWordingFacts(step);
      evidence = { ...nearby, facts: { ...nearby.facts, nearby: true }, template: `CodeDNA could only trace a nearby step at line ${step.code.highlightLine}. ${nearby.template}` };
    }
    if (!evidence) {
      if (!excerptsOf(bundle, ask.path).some(covers)) return { problem: 'CodeDNA doesn’t show that line, so it can’t be asked about.' };
      return { kind: ask.kind, facts: { file: ask.path, requestedLine: ask.line, confidence: 'gap' }, names: [ask.path], template: 'CodeDNA could not trace a step on this line.' };
    }
    return { kind: ask.kind, ...evidence, facts: { ...evidence.facts, requestedLine: ask.line }, ...(ask.question ? { context: ask.question } : {}) };
  }
  const feature = bundle.features.find((item) => item.id === ask.featureId);
  if (!feature) return { problem: 'That feature isn’t in this project.' };
  if (ask.kind === 'explain-step') {
    const index = feature.steps.findIndex((step) => step.id === ask.stepId);
    const step = feature.steps[index];
    if (!step) return { problem: 'That step isn’t in this feature.' };
    const traced = stepWordingFacts(step);
    const effects = feature.effects.filter((effect) => effect.stepId === step.id && effect.confidence !== 'gap').map((effect) => ({ kind: effect.kind, effect: effect.label.slice(0, 100) }));
    return { ...traced, kind: ask.kind, facts: { flow: feature.title.slice(0, 120), ...traced.facts, ...(step.when?.length ? { conditional: true } : {}), ...(effects.length ? { effects } : {}) } };
  }
  if (ask.kind === 'explain-flow') {
    const { steps, partial } = flowOverview(feature);
    const milestones = steps.map((step) => `Step ${step.number}. ${step.conditional ? 'On some paths: ' : ''}${step.action}.`);
    if (partial || !steps.length) milestones.push('CodeDNA could not follow the complete flow.');
    return { kind: ask.kind, facts: { flow: feature.title.slice(0, 120), startsWith: feature.entryKind, steps, partial }, names: [], template: milestones.join('\n') };
  }
  const traced = feature.steps.flatMap((step, index) => step.confidence === 'gap' ? [] : [{ step, number: index + 1 }]).slice(0, 16);
  const steps = traced.map(({ step, number }) => ({ number, action: stepWordingFacts(step).facts.action, stage: step.stage, ...location(step.code), ...(step.when?.length ? { conditional: true } : {}) }));
  const fallback = traced.filter(({ step }) => !step.when?.length).slice(0, 4);
  return {
    kind: ask.kind,
    facts: { flow: feature.title.slice(0, 120), steps, partial: feature.partial || feature.steps.some((step) => step.confidence === 'gap') },
    names: [],
    context: ask.text.trim(),
    template: fallback.length
      ? `Compare your explanation with these traced steps.\n\n${fallback.map(({ step, number }) => `Step ${number}. ${step.title}`).join('\n')}`
      : 'CodeDNA could not trace enough steps to check your explanation.',
  };
}

/** The consent preview and the CLI provider use the same redacted facts and learner context. */
export function aiPromptFor(bundle: TutorBundle, ask: AiAsk): AiPrompt | { problem: string } {
  const found = tutorFacts(bundle, ask);
  if ('problem' in found) return found;
  const packet = redactFactPacket(found);
  return { ...explainPrompt(packet), packet };
}
