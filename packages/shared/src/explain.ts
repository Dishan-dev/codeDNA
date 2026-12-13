import type { Feature, FileRole } from './analysis.js';
import { knownCause } from './plain.js';
import type { QaCheck, QaStepResult } from './qa.js';

/**
 * The AI layer's contract: the engine finds every fact; a small model only turns a packet of those
 * facts into plain words. Each packet lists the names (files, routes, fields, functions) it holds,
 * and any answer naming something outside that list is thrown away for the template text.
 */

export type ExplainKind = 'file-summary' | 'broken-cause';

/** What the page asks for: a file's summary, or why a tested flow broke. */
export type ExplainAsk = { kind: 'file-summary'; path: string } | { kind: 'broken-cause'; checkId: string };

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

export function readExplainAsk(value: unknown): ExplainAsk | string {
  if (!value || typeof value !== 'object') return 'Say what to explain.';
  const ask = value as Record<string, unknown>;
  if (ask.kind === 'file-summary' && typeof ask.path === 'string' && ask.path.length < 400) return { kind: 'file-summary', path: ask.path };
  if (ask.kind === 'broken-cause' && typeof ask.checkId === 'string' && ask.checkId.length < 400) return { kind: 'broken-cause', checkId: ask.checkId };
  return 'Unknown kind of explanation.';
}

/** Names a piece of text mentions that look like code: paths, routes, `code`, camelCase and snake_case words. */
export function namesIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/`([^`]{1,80})`/g)) found.add(match[1]!.trim());
  for (const match of text.matchAll(/(?:^|[\s(“"'])((?:[\w.@-]+\/)+[\w.[\]-]+)/g)) found.add(match[1]!.replace(/[.,;:)]+$/, ''));
  for (const match of text.matchAll(/(?:^|[\s(“"'])(\/[\w[\]/-]*[\w\]])/g)) found.add(match[1]!);
  for (const match of text.matchAll(/\b[\w-]+\.(?:tsx?|jsx?|mjs|cjs|json)\b/g)) found.add(match[0]);
  for (const match of text.matchAll(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b|\b[a-z]+(?:_[a-z0-9]+)+\b/g)) found.add(match[0]);
  return [...found];
}

/**
 * The output check: every code-like name in the answer must be in the packet. A path also passes
 * when the packet has it, a route when the packet has it with or without [params].
 */
export function checkAnswer(text: string, packet: Pick<FactPacket, 'names'>): { ok: true } | { ok: false; unknown: string[] } {
  const known = new Set(packet.names.flatMap((name) => [name, name.toLowerCase(), name.split('/').pop() ?? name]));
  const unknown = namesIn(text).filter((name) => !known.has(name) && !known.has(name.toLowerCase()));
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
  return packet.kind === 'file-summary'
    ? 'In one plain sentence, say what this file does in the app.'
    : 'In one or two plain sentences, say the most likely cause of this failure. Then write a line starting "Fix:" with one concrete thing to change. If the facts are not enough to tell, say the cause is not known.';
}

/** The request for one packet: the fixed system prompt, and the facts with what to write. */
export function explainPrompt(packet: FactPacket): { system: string; user: string } {
  return { system: EXPLAIN_SYSTEM, user: `Facts (JSON):\n${JSON.stringify(packet.facts, null, 1)}\n\n${explainAsk(packet)}` };
}
