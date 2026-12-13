import type { Feature, FileRole } from './analysis.js';
import { flowTitle } from './flow-wording.js';
import type { LearningPart, RepoBundle } from './learning.js';
import { knownCause } from './plain.js';
import type { QaCheck, QaStepResult } from './qa.js';
import { qaTriggerOf } from './qa-plan.js';

/**
 * The AI layer's contract: the engine finds every fact; a small model only turns a packet of those
 * facts into plain words. Each packet lists the names (files, routes, fields, functions) it holds,
 * and any answer naming something outside that list is thrown away for the template text.
 */

export type ExplainKind = 'file-summary' | 'broken-cause' | 'part-wording' | 'step-wording' | 'prediction-hint' | 'flow-title';

export type LearningWordingAsk =
  | { kind: 'part-wording'; partId: string }
  | { kind: 'step-wording'; featureId: string; stepId: string }
  | { kind: 'prediction-hint'; lessonId: string; predictionId: string };

/** What the page asks for: a file's summary, or why a tested flow broke. */
export type ExplainAsk = { kind: 'file-summary'; path: string } | { kind: 'broken-cause'; checkId: string } | { kind: 'flow-title'; featureId: string } | LearningWordingAsk;

export interface FactPacket {
  kind: ExplainKind;
  /** The facts, exactly as sent. Small: a few hundred tokens. */
  facts: Record<string, unknown>;
  /** Every file, route, field and code name in the facts: the only names an answer may use. */
  names: string[];
  /** The template text shown when AI is off, over its limit, or its answer fails the check. */
  template: string;
}

/** AI-written text, tagged, with the facts it came from so the page can show them. */
export interface AiText {
  text: string;
  /** "ai" when a model wrote it just now, "cache" when it was written before for the same facts. */
  source: 'ai' | 'cache';
  model: string;
  facts: Record<string, unknown>;
}

/** What the page gets back: AI text, or the template and why AI wasn't used. */
export type ExplainResult = AiText | { source: 'template'; text: string; reason: string };

export const EXPLAIN_SYSTEM = [
  'You turn facts about one part of a web app into plain words for a beginner.',
  'Use only the facts you are given. If the facts do not say something, say it is not known; never guess.',
  'Only name files, routes, fields and functions that appear in the facts, spelled exactly as there.',
  'Write short, plain sentences. No lists, no headings, no markdown, no code blocks.',
].join(' ');

const MAX_EXCERPT_LINES = 30;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const identifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 480;

export function readExplainAsk(value: unknown): ExplainAsk | string {
  if (!value || typeof value !== 'object') return 'Say what to explain.';
  const ask = value as Record<string, unknown>;
  if (ask.kind === 'file-summary' && typeof ask.path === 'string' && ask.path.length < 400) return { kind: 'file-summary', path: ask.path };
  if (ask.kind === 'broken-cause' && typeof ask.checkId === 'string' && ask.checkId.length < 400) return { kind: 'broken-cause', checkId: ask.checkId };
  if (ask.kind === 'part-wording' && identifier(ask.partId)) return { kind: ask.kind, partId: ask.partId };
  if (ask.kind === 'flow-title' && identifier(ask.featureId)) return { kind: ask.kind, featureId: ask.featureId };
  if (ask.kind === 'step-wording' && identifier(ask.featureId) && identifier(ask.stepId)) return { kind: ask.kind, featureId: ask.featureId, stepId: ask.stepId };
  if (ask.kind === 'prediction-hint' && identifier(ask.lessonId) && identifier(ask.predictionId)) return { kind: ask.kind, lessonId: ask.lessonId, predictionId: ask.predictionId };
  return 'Unknown kind of explanation.';
}

/** Product and tech words that look like code names but are plain English in an answer. */
const PLAIN_WORDS = new Set(['JavaScript', 'TypeScript', 'GitHub', 'GitLab', 'NextAuth', 'NextJS', 'PostgreSQL', 'MySQL', 'MongoDB', 'GraphQL', 'OpenAPI', 'YouTube', 'LinkedIn', 'PayPal', 'WordPress', 'iPhone', 'iPad', 'macOS', 'iOS', 'eBay', 'OAuth', 'Next.js', 'Node.js', 'Vue.js', 'e.g', 'i.e', 'JSON', 'HTML', 'CSS', 'HTTP', 'HTTPS', 'URL', 'API', 'SQL', 'ID', 'UI', 'OK']);

/**
 * Names a piece of text mentions that look like code: `code`, paths, routes, file names,
 * camelCase, snake_case, CONSTANT_CASE, multi-word PascalCase, dotted names and calls.
 */
export function namesIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/`([^`]{1,80})`/g)) found.add(match[1]!.trim());
  for (const match of text.matchAll(/(?:^|[\s(“"'])((?:[\w.@-]+\/)+[\w.[\]-]+)/g)) found.add(match[1]!.replace(/[.,;:)]+$/, ''));
  for (const match of text.matchAll(/(?:^|[\s(“"'])(\/[\w[\]/-]*[\w\]])/g)) found.add(match[1]!);
  for (const match of text.matchAll(/\b[\w-]+\.(?:tsx?|jsx?|mjs|cjs|json)\b/g)) found.add(match[0]);
  for (const match of text.matchAll(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b|\b[a-z]+(?:_[a-z0-9]+)+\b/g)) found.add(match[0]);
  for (const match of text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)) found.add(match[0]);
  for (const match of text.matchAll(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+\b/g)) found.add(match[0]);
  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)(?=[^\w.]|\.(?:\s|$)|$)/g)) if (!/\.(?:tsx?|jsx?|mjs|cjs|json)$/.test(match[1]!)) found.add(match[1]!);
  for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*)\(\)?/g)) if (text[match.index! + match[1]!.length] === '(') found.add(match[1]!);
  for (const match of text.matchAll(/\b(?:field|function|file|route|key) (?:named |called )?["“']([A-Za-z_$][\w$-]*)["”']/gi)) found.add(match[1]!);
  for (const match of text.matchAll(/\b(?:field|function|file|route|key) (?:named|called) ([A-Za-z_$][\w$-]*)\b/gi)) found.add(match[1]!);
  return [...found].filter((name) => !PLAIN_WORDS.has(name));
}

/** A route with [params] as a pattern, so `/notes/42` is known when `/notes/[id]` is. */
function routePattern(route: string): RegExp | undefined {
  if (!route.startsWith('/') || !route.includes('[')) return undefined;
  const source = route
    .split('/')
    .map((segment) => (/^\[\[?\.\.\./.test(segment) ? '.+' : /^\[.+\]$/.test(segment) ? '[^/]+' : segment.replace(/[.*+?^${}()|\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${source}$`);
}

/** Every string inside the facts, however deep. */
function factStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value);
  else if (Array.isArray(value)) value.forEach((item) => factStrings(item, into));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => (into.push(key), factStrings(item, into)));
  return into;
}

/**
 * The grounding check: every code-like name in the answer (file, function, route, field) must
 * be in the packet, either in its names or written in its facts. A path also passes by its last
 * part, a route when the packet has it with [params], a dotted name or call when all its parts
 * are known. Anything else means the answer made a name up, and the template is used instead.
 */
export function checkAnswer(text: string, packet: Pick<FactPacket, 'names'> & { facts?: Record<string, unknown> }): { ok: true } | { ok: false; unknown: string[] } {
  const fromFacts = packet.facts ? factStrings(packet.facts).flatMap((value) => [value, ...namesIn(value)]) : [];
  const all = [...packet.names, ...fromFacts];
  const known = new Set(all.flatMap((name) => [name, name.toLowerCase(), name.split('/').pop() ?? name]));
  const patterns = all.flatMap((name) => routePattern(name) ?? []);
  const isKnown = (name: string): boolean =>
    known.has(name) || known.has(name.toLowerCase()) || patterns.some((pattern) => pattern.test(name)) || (/^[\w$]+(?:\.[\w$]+)+$/.test(name) && name.split('.').every((part) => known.has(part) || known.has(part.toLowerCase())));
  const unknown = namesIn(text).filter((name) => !isKnown(name));
  return unknown.length ? { ok: false, unknown } : { ok: true };
}

const namesOf = (values: Iterable<string | undefined>) => [...new Set([...values].filter((value): value is string => !!value))];

/** Words in step titles that are code: `Runs getSession` → getSession; `POST /api/coupons` → /api/coupons. */
function codeNamesIn(titles: readonly string[]): string[] {
  return titles.flatMap((title) => namesIn(title).concat([...title.matchAll(/\b(?:Runs|runs) ([A-Za-z_$][\w$]*)/g)].map((match) => match[1]!)));
}

/** The facts for a file card: where it sits, what happens in it, the flows it is in, its data. */
export function fileFacts(path: string, features: readonly Feature[], role?: FileRole): FactPacket | undefined {
  const flows = features.filter((feature) => feature.steps.some((step) => step.code.path === path));
  if (!flows.length) return undefined;
  const steps = namesOf(flows.flatMap((feature) => feature.steps.filter((step) => step.code.path === path).map((step) => step.title))).slice(0, 14);
  const receives = role?.receives ?? namesOf(flows.flatMap((feature) => feature.steps.filter((step) => step.code.path === path).flatMap((step) => (step.data?.in ?? []).map((item) => item.name))));
  const passes = role?.passes ?? namesOf(flows.flatMap((feature) => feature.steps.filter((step) => step.code.path === path).flatMap((step) => (step.data?.out ?? []).map((item) => item.name))));
  const gates = namesOf(flows.flatMap((feature) => (feature.gates ?? []).filter((gate) => gate.code.path === path && gate.condition).map((gate) => `${gate.kind}: ${gate.condition}`)));
  const routes = namesOf(flows.map((feature) => feature.page));
  const facts: Record<string, unknown> = {
    file: path,
    layer: role?.layer ?? 'unknown',
    templateCaption: role?.caption,
    whatHappensHere: steps,
    usedInFlows: flows.map((feature) => feature.title).slice(0, 10),
    pages: routes,
    receives: receives.filter((name) => name !== '…'),
    passesOn: passes.filter((name) => name !== '…'),
    ...(gates.length ? { checks: gates } : {}),
  };
  return {
    kind: 'file-summary',
    facts,
    names: namesOf([path, ...path.split('/'), ...routes, ...receives, ...passes, ...codeNamesIn([...steps, ...gates]), ...flows.flatMap((feature) => [feature.codeName])]),
    template: role?.caption ?? path,
  };
}

/** The facts for a broken report: what the tester did, what broke, the answer, the errors and the code. */
export function brokenFacts(check: QaCheck, feature: Feature, template: string): FactPacket {
  const steps = check.steps ?? [];
  const at = steps.findIndex((step) => step.status === 'failed');
  const broken: QaStepResult | undefined = at >= 0 ? steps[at] : undefined;
  const traced = [...steps.slice(0, at >= 0 ? at + 1 : steps.length)].reverse().find((step) => step.featureStepId)?.featureStepId;
  const step = traced ? feature.steps.find((item) => item.id === traced) : undefined;
  const http = broken?.http ?? [...steps].reverse().find((item) => item.http)?.http;
  const excerpt = step?.code.excerpt ? step.code.excerpt.split('\n').slice(0, MAX_EXCERPT_LINES).join('\n') : undefined;
  const evidence = (check.evidence ?? []).slice(0, 8).map((line) => clip(line, 300));
  const known = knownCause(check);
  const facts: Record<string, unknown> = {
    flow: feature.title,
    case: check.caseKind ?? check.title,
    whatBroke: template,
    testerDid: steps.slice(0, at >= 0 ? at + 1 : steps.length).map((item) => item.label),
    ...(broken?.detail ? { brokenStep: `${broken.label}: ${broken.detail}` } : {}),
    ...(check.detail ? { testSaw: check.detail } : {}),
    ...(http ? { request: `${http.method} ${http.url.replace(/^https?:\/\/[^/]+/, '')}`, ...(http.status ? { status: http.status } : {}), ...(http.sent?.length ? { fieldsSent: http.sent } : {}) } : {}),
    ...(evidence.length ? { errors: evidence } : {}),
    ...(step ? { file: step.code.path, line: step.code.highlightLine, ...(excerpt ? { code: excerpt } : {}) } : {}),
    ...(feature.rules?.length ? { rulesInTheCode: feature.rules.slice(0, 8).map((rule) => rule.source) } : {}),
    ...(known ? { commonPattern: known.cause } : {}),
  };
  const textNames = namesIn([excerpt ?? '', ...evidence, check.detail ?? '', broken?.detail ?? '', ...(feature.rules ?? []).map((rule) => rule.source)].join('\n'));
  return {
    kind: 'broken-cause',
    facts,
    names: namesOf([
      feature.page,
      feature.codeName,
      ...(step ? [step.code.path, ...step.code.path.split('/')] : []),
      ...(http ? [http.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]] : []),
      ...(http?.sent ?? []),
      ...(feature.rules ?? []).flatMap((rule) => [rule.field]),
      ...feature.steps.map((item) => item.code.path),
      ...codeNamesIn(feature.steps.map((item) => item.title)),
      ...textNames,
    ]),
    template,
  };
}

/** What to write for a packet, in plain words. */
export function explainAsk(packet: Pick<FactPacket, 'kind'>): string {
  switch (packet.kind) {
    case 'file-summary':
      return 'In one plain sentence, say what this file does in the app.';
    case 'broken-cause':
      return 'In one or two plain sentences, say the most likely cause of this failure. Then write a line starting "Fix:" with one concrete thing to change. If the facts are not enough to tell, say the cause is not known.';
    case 'part-wording':
      return 'Write two lines in the text value. Put a short name (at most 60 characters) on the first line and exactly two plain sentences about this part on the second.';
    case 'step-wording':
      return 'In one plain sentence, describe what this traced step does. Keep the same action and level of certainty.';
    case 'prediction-hint':
      return 'Rewrite the hint as one friendly sentence that guides the learner to the evidence without giving the answer.';
    case 'flow-title':
      return 'Rewrite the template as one short task name that starts with a verb. Keep the same action. Use at most 72 characters and leave off ending punctuation.';
  }
}

/** The request for one packet: the fixed system prompt, and the facts with what to write. */
export function explainPrompt(packet: FactPacket): { system: string; user: string } {
  return { system: EXPLAIN_SYSTEM, user: `Facts (JSON):\n${JSON.stringify(packet.facts, null, 1)}\n\n${explainAsk(packet)}` };
}

export function learningPartSummary(part: Pick<LearningPart, 'files'>, lessons: number): string {
  return `This part brings together ${part.files.length} ${part.files.length === 1 ? 'file' : 'files'}. ${lessons ? 'Follow the lessons to see how they work together.' : 'Open the files to see how this part is built.'}`;
}

export function flowTitleFacts(feature: Feature): FactPacket {
  const template = flowTitle(feature);
  const trigger = qaTriggerOf(feature);
  const handler = feature.codeName && /^[A-Za-z_$][\w$]{0,79}$/.test(feature.codeName) ? feature.codeName : undefined;
  const facts = {
    template: clip(template, 160),
    beginsWith: feature.entryKind,
    ...(trigger ? { control: clip(trigger.label, 100), action: trigger.verb } : {}),
    ...(feature.page ? { page: clip(feature.page, 160) } : {}),
    ...(handler ? { handler } : {}),
  };
  return { kind: 'flow-title', facts, names: namesOf([facts.page, handler]), template };
}

/** The name and summary are shown together or the part keeps its template. */
export function readPartWording(text: string): { title: string; summary: string } | undefined {
  const [title, summary, ...extra] = text.split(/\r?\n/).map((line) => line.trim());
  if (!title || title.length > 60 || !summary || extra.length || /[?!.]$/.test(title) || typeof Intl.Segmenter !== 'function') return undefined;
  const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(summary)];
  return sentences.length === 2 && /[.!?]$/.test(summary) ? { title, summary } : undefined;
}

/** The client's IDs only select facts from the analyzed bundle. Source and excerpts stay local. */
export function learningWordingFacts(bundle: RepoBundle, ask: LearningWordingAsk): FactPacket | undefined {
  if (ask.kind === 'part-wording') {
    const part = bundle.learningPath?.parts.find((item) => item.id === ask.partId);
    if (!part) return undefined;
    const featureIds = new Set(part.featureIds);
    const lessons = bundle.plan.path.filter((id) => featureIds.has(bundle.plan.lessons[id]?.featureId ?? '')).length;
    const flows = bundle.features.filter((feature) => featureIds.has(feature.id) && feature.entryKind !== 'link').slice(0, 5);
    const files = part.files.slice(0, 6);
    const facts = { part: part.title, files, fileCount: part.files.length, lessons, flows: flows.map((flow) => clip(flow.title, 100)) };
    return { kind: ask.kind, facts, names: files, template: `${part.title}\n${learningPartSummary(part, lessons)}` };
  }
  if (ask.kind === 'prediction-hint') {
    const lesson = Object.hasOwn(bundle.plan.lessons, ask.lessonId) ? bundle.plan.lessons[ask.lessonId] : undefined;
    const question = lesson?.predictions?.find((item) => item.id === ask.predictionId);
    if (!question) return undefined;
    return { kind: ask.kind, facts: { hint: question.hint }, names: [], template: question.hint };
  }
  const feature = bundle.features.find((item) => item.id === ask.featureId);
  const step = feature?.steps.find((item) => item.id === ask.stepId);
  if (!feature || !step || step.confidence === 'gap') return undefined;
  const check = /^Checks (!?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/.exec(step.title)?.[1];
  const action = check ? 'Checks a condition'
    : /^Checks /.test(step.title) ? 'Checks a value or condition'
    : step.title.startsWith('Stops early') ? 'Stops this part of the flow early'
    : /[{}\x60()=]/.test(step.title) ? `Performs a traced ${step.stage} step`
    : clip(step.title, 100);
  const fields = namesOf([...(step.data?.in ?? []), ...(step.data?.out ?? [])]
    .filter((item) => item.confidence !== 'gap' && /^[A-Za-z_$][\w$.-]{0,60}$/.test(item.name)).map((item) => item.name)).slice(0, 8);
  const facts = {
    action, file: step.code.path, line: step.code.highlightLine, stage: step.stage,
    confidence: step.confidence, concepts: step.concepts, ...(check ? { condition: check } : {}), ...(fields.length ? { fields } : {}),
  };
  return { kind: ask.kind, facts, names: [step.code.path, ...codeNamesIn([action]), ...(check ? [check.replace(/^!/, '')] : []), ...fields], template: step.plain };
}
