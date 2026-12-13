import { actionWords, flowTitle, isAiSuspicion, qaCheckSummary, qaPlanFor, qaStatusOf, startsWithAction, worstStatus, type Feature, type QaCheck, type QaReport, type Step, type StepStage } from '@codedna/shared';
export { flowTitle } from '@codedna/shared';

/**
 * What the sidebar shows, worked out from `codedna analyze --json` and `.codedna/qa-report.json`.
 * No `vscode` import here, so it runs in plain tests. The same analysis supplies the parts, flows and results.
 */

/** A flow's health in one word. Colour always comes with the word. */
export type Health = 'works' | 'broken' | 'flaky' | 'ai' | 'look' | 'reachable' | 'untested';
export const HEALTH_LABEL: Record<Health, string> = { broken: 'Broken', flaky: 'Flaky', ai: 'AI suspicion', look: 'To look at', works: 'Passed', reachable: 'Reachable', untested: 'Not tested' };
const ORDER: Record<Health, number> = { broken: 0, flaky: 1, ai: 2, works: 3, look: 4, reachable: 5, untested: 6 };
const evidenceOrder: readonly Health[] = ['broken', 'flaky', 'ai', 'look', 'works', 'reachable', 'untested'];

export interface FlowItem {
  id: string;
  feature: Feature;
  title: string;
  aiTitle?: boolean;
  health: Health;
  /** The flow's page in the app: /r/<repo>/flow/<slug>. */
  slug: string;
  /** The same button drawn more than once on a page (a desktop and a mobile menu) is one flow. */
  places: number;
  trace?: string;
}
export interface PartItem {
  title: string;
  hue?: Hue;
  flows: FlowItem[];
}

/** Something a person sets out to do: not a plain link, not a small detail. */
export const isMain = (feature: Feature) => feature.importance !== 'detail' && feature.entryKind !== 'link';

const tidy = (value: string) => value.trim().replace(/[\s·:;.!?…]+$/, '');
const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

const stageText: Record<StepStage, string> = {
  click: 'Use the control', form: 'Use the form', client: 'Run the button action', request: 'Send a request',
  server: 'Handle the request', check: 'Check whether the action can continue', logic: 'Work out what to do next',
  database: 'Use saved data', external: 'Contact another service', response: 'Send back the result', screen: 'Update the screen',
};

function stepLabel(step: Step): string {
  const title = tidy(step.title);
  if (step.confidence === 'gap') return 'Continue in code that runs later';
  if (/^Stops early\b/.test(title)) return 'Stops early';
  if (/^Stops with an error\b/.test(title)) return 'Stops with an error';
  if (/^Sends you to \/(?:login|sign-?in)(?:$|\/|\?)/i.test(title)) return 'Opens the sign-in page';
  if (/^Sends you to \//.test(title)) return 'Opens another page';
  if (/^Reads (?:the )?session cookie$/i.test(title)) return 'Reads the session cookie';
  if (/^Checks the data with /.test(title)) return 'Validates the data';
  const call = /^(?:the server )?(?:runs|calls)\s+([\w.]+)/i.exec(title)?.[1]?.split('.').at(-1);
  if (call) {
    const name = actionWords(call.replace(/^(?:handle|on)(?=[A-Z_])/, ''));
    if (startsWithAction(name)) return titleCase(name);
  }
  if (step.stage === 'check' || !title || /[!<>=`{}()]|\[|\]|\/|\b\w+\.\w+\b|\b[a-z]+[A-Z][a-zA-Z]*\b/.test(title)) return stageText[step.stage];
  if (/^(?:the server )?(?:runs|calls)\b/i.test(title)) return stageText[step.stage];
  return title;
}

function conditionWords(source: string): string | undefined {
  const condition = source.trim().replace(/^if\s*\((.*)\)$/, '$1');
  if (/^!(?:session|user|isLoggedIn|isAuthenticated)$/i.test(condition)) return 'you’re signed out';
  if (/^!(?:parsed|result)\.success$/.test(condition)) return 'the input fails validation';
  const simple = /^(!)?([a-z][a-z\d_]*)(?:\.trim\(\))?$/i.exec(condition);
  if (!simple?.[2]) return undefined;
  if (/^(?:url|appUrl|appAddress)$/i.test(simple[2])) return simple[1] ? 'no app address is set' : 'an app address is set';
  if (/^(?:is|has|can)[A-Z]/.test(simple[2])) return undefined;
  const name = actionWords(simple[2]);
  return `the ${name} ${simple[1] ? 'is missing' : 'is present'}`;
}

export interface FlowStep {
  label: string;
  step: Step;
  related: Step[];
}

/** Keep original source locations while giving each distinct step a short display label. */
export function flowSteps(feature: Feature): FlowStep[] {
  const displayed: FlowStep[] = [];
  const byId = new Map(feature.steps.map((step) => [step.id, step]));
  const branches = new Map(feature.branches.map((branch) => [branch.stepId, branch]));
  const samePath = (left: Step, right: Step) => JSON.stringify(left.when ?? []) === JSON.stringify(right.when ?? []);
  for (let index = 0; index < feature.steps.length; index++) {
    const step = feature.steps[index]!;
    const branch = branches.get(step.id);
    const condition = branch && conditionWords(branch.condition);
    const nextId = branch?.outcomes.find((item) => item.label === 'Yes')?.nextStepId;
    const next = nextId ? byId.get(nextId) : undefined;
    const outcome = next && next.stage !== 'check' && next.confidence !== 'gap' ? stepLabel(next) : undefined;
    const label = condition && outcome ? `If ${condition} → ${outcome.charAt(0).toLowerCase()}${outcome.slice(1)}` : stepLabel(step);
    const related: Step[] = [];
    if (condition && next && outcome?.startsWith('Stops ') && feature.steps[index + 1] === next) {
      related.push(next);
      index++;
    }
    const previous = displayed.at(-1);
    if (previous?.label === label && previous.step.stage === step.stage && previous.step.title === step.title && samePath(previous.step, step)) {
      previous.related.push(step, ...related);
    } else displayed.push({ label, step, related });
  }
  return displayed;
}

/** FNV-1a, 32-bit, as in @codedna/core: the slug of a flow's page. */
export function featureSlug(key: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    value ^= key.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return `f-${value.toString(16).padStart(8, '0')}`;
}

/** The last test's checks for each flow case, by id ("flow:<feature>:<case>"). */
export function flowChecks(report: QaReport | undefined): Map<string, QaCheck> {
  const checks = new Map<string, QaCheck>();
  for (const suite of report?.suites ?? []) if (suite.runner === 'flows') for (const check of suite.checks) checks.set(check.id, check);
  return checks;
}

function healthOf(results: readonly QaCheck[]): Health {
  const ran = results.map((check) => qaStatusOf(check));
  if (!ran.some((status) => status !== 'skipped')) return 'untested';
  const worst = worstStatus(ran);
  if (worst === 'failed') return 'broken';
  if (worst === 'flaky') return 'flaky';
  if (results.some((check) => isAiSuspicion(check))) return 'ai';
  if (worst === 'warning') return 'look';
  if (results.some((check) => check.id.endsWith(':happy-path') && qaStatusOf(check) === 'passed')) return 'works';
  return results.some((check) => check.id.endsWith(':reach') && qaStatusOf(check) === 'passed') ? 'reachable' : 'untested';
}

/** Report files can be imported. Only accept CodeDNA's relative replay archive names. */
export function replayFile(value: unknown): string | undefined {
  return typeof value === 'string' && /^run-\d{8}-\d{6}\/[a-z0-9-]+\.zip$/.test(value) ? `.codedna/qa/${value}` : undefined;
}

/** Count browser evidence so a page visit alone cannot stand in for an interaction. */
export function liveFlowCounts(checks: readonly QaCheck[], features: ReadonlyMap<string, Feature>): { found: number; actions: number; links: number } {
  const found = new Set<string>();
  let actions = 0;
  let links = 0;
  for (const check of checks) {
    const feature = check.featureId && features.get(check.featureId);
    if (!feature) continue;
    if (check.steps?.some((step) => step.kind === 'find' && step.status === 'passed')) found.add(feature.id);
    const tried = check.steps?.some((step) => step.kind === 'press' && step.status !== 'skipped');
    if (!tried) continue;
    if (feature.entryKind === 'link') links++;
    else actions++;
  }
  return { found: found.size, actions, links };
}

/** Every main flow by part, with the most urgent results at the top. */
export function flowTree(features: readonly Feature[], report?: QaReport, includeOtherControls = false): PartItem[] {
  const checks = flowChecks(report);
  const byPart = new Map<string, PartItem>();
  const seen = new Map<string, FlowItem>();
  for (const feature of features) {
    if (!isMain(feature) && !(includeOtherControls && ['link', 'form-action', 'event-handler'].includes(feature.entryKind))) continue;
    const title = feature.section ?? feature.area ?? 'Your app';
    const part = byPart.get(title) ?? { title, flows: [] };
    byPart.set(title, part);
    const key = JSON.stringify([title, feature.title, feature.page ?? feature.pageTitle, feature.entryKind]);
    const results = checks.size ? qaPlanFor(feature, { discoverPage: true, deep: true }).cases.flatMap((entry) => checks.get(`flow:${feature.id}:${entry.kind}`) ?? []) : [];
    const traces = results.filter((check) => replayFile(check.trace));
    const trace = (traces.find((check) => qaStatusOf(check) === 'failed') ?? traces[0])?.trace;
    const item: FlowItem = { id: feature.id, feature, title: flowTitle(feature), health: healthOf(results), slug: featureSlug(feature.key), places: 1, ...(trace ? { trace } : {}) };
    // The sidebar groups alternate copies of a control. Testing keeps each real target.
    const twin = includeOtherControls ? undefined : seen.get(key);
    if (twin) {
      twin.places++;
      if (evidenceOrder.indexOf(item.health) < evidenceOrder.indexOf(twin.health)) {
        Object.assign(twin, item, { id: twin.id, places: twin.places });
        if (!trace) delete twin.trace;
      }
      continue;
    }
    if (!includeOtherControls) seen.set(key, item);
    part.flows.push(item);
  }
  const parts = [...byPart.values()];
  for (const part of parts) {
    part.hue = partHue(parts, part.title);
    part.flows.sort((a, b) => ORDER[a.health] - ORDER[b.health]);
  }
  return parts.sort((a, b) => ORDER[a.flows[0]!.health] - ORDER[b.flows[0]!.health]);
}

/** "3 work · 1 broken", for the sidebar's header. */
export function healthSummary(parts: readonly PartItem[]): string {
  const counts: Record<Health, number> = { works: 0, broken: 0, flaky: 0, ai: 0, look: 0, reachable: 0, untested: 0 };
  for (const part of parts) for (const flow of part.flows) counts[flow.health]++;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const said = [counts.broken && `${counts.broken} broken`, counts.flaky && `${counts.flaky} flaky`, counts.ai && `${counts.ai} with AI suspicions`, counts.works && `${counts.works} passed`, counts.look && `${counts.look} to look at`, counts.reachable && `${counts.reachable} reachable`].filter(Boolean);
  if (said.length && counts.untested) said.push(`${counts.untested} untested`);
  return `${total} ${total === 1 ? 'flow' : 'flows'} found${said.length ? ` · ${said.join(' · ')}` : counts.untested ? ' · not tested yet' : ''}`;
}

/** A codicon for each kind of step, so the list reads like the map. */
export const STAGE_ICON: Record<StepStage, string> = {
  click: 'debug-start',
  form: 'edit',
  client: 'browser',
  request: 'arrow-right',
  server: 'server',
  check: 'shield',
  logic: 'symbol-method',
  database: 'database',
  external: 'globe',
  response: 'arrow-left',
  screen: 'window',
};

/** The local page's address, from the line `codedna` prints when it is ready. */
export function serverUrlFrom(output: string): string | undefined {
  return /\bOpen (http:\/\/(?:localhost|127\.0\.0\.1):\d+\/r\/[A-Za-z0-9._-]+)/.exec(output)?.[1];
}

/** One argument for a shell command line, quoted for the platform's shell. */
export function shellQuote(value: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `"${value.replace(/"/g, '')}"`;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Use the installed CLI as a Node entry point. A configured command runs as written. */
export type CliCommand = string | { entry: string };
export const cliCommand = (setting: string | undefined, entry: string): CliCommand => setting?.trim() || { entry };
export const cliKey = (command: CliCommand): string => typeof command === 'string' ? command : command.entry;

/** Keep consent scoped to a specific workspace app and the address that can receive test data. */
export async function approveTestCopy(
  state: { get(key: string): unknown; update(key: string, value: boolean): PromiseLike<void> },
  folder: string,
  url: string | undefined,
  ask: () => PromiseLike<boolean>,
): Promise<boolean> {
  const key = url ? 'codedna.fullConsent:' + folder + ':' + new URL(url).origin : 'codedna.lookConsent:' + folder;
  if (state.get(key) === true) return true;
  const approved = await ask();
  if (approved) await state.update(key, true);
  return approved;
}

/** A place in the app's code, relative to the app folder; lines count from 1. */
export interface CodePlace {
  path: string;
  line: number;
  endLine: number;
}

const placeOf = (code: { path: string; highlightLine: number; highlightEndLine?: number }): CodePlace => ({ path: code.path, line: code.highlightLine, endLine: code.highlightEndLine ?? code.highlightLine });

/** Where a check went wrong in the code: the step that failed, else where the flow starts. */
export function failurePlace(check: QaCheck, feature: Feature): CodePlace {
  const bad = check.steps?.find((step) => (step.status === 'failed' || step.status === 'flaky' || step.status === 'warning') && step.featureStepId);
  const step = bad && feature.steps.find((item) => item.id === bad.featureStepId);
  return placeOf(step ? step.code : feature.entry);
}

/** One line in the Problems panel. */
export interface Problem extends CodePlace {
  severity: 'error' | 'warning';
  message: string;
  featureId: string;
}

/**
 * The last report's failures, for the Problems panel: one per flow (its worst check), at the
 * line where it went wrong. Flows and journeys both count; a journey is filed under its task.
 */
export function problemsFrom(features: readonly Feature[], report: QaReport | undefined): Problem[] {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const worst = new Map<string, QaCheck>();
  for (const suite of report?.suites ?? []) {
    if (suite.runner !== 'flows' && suite.runner !== 'journeys') continue;
    for (const check of suite.checks) {
      const status = qaStatusOf(check, suite.runner);
      if (!['failed', 'flaky', 'warning'].includes(status) || !check.featureId || !byId.has(check.featureId)) continue;
      const seen = worst.get(check.featureId);
      if (!seen || (qaStatusOf(seen) !== status && worstStatus([qaStatusOf(seen), status]) === status)) worst.set(check.featureId, check);
    }
  }
  return [...worst].map(([featureId, check]) => {
    const feature = byId.get(featureId)!;
    const what = check.journeyId ? `journey “${check.title}”` : `“${feature.title}”`;
    const status = qaStatusOf(check);
    const label = isAiSuspicion(check) ? 'AI suspicion' : status === 'failed' ? 'Broken' : status === 'flaky' ? 'Flaky' : 'To look at';
    return {
      ...failurePlace(check, feature),
      severity: status === 'failed' ? 'error' : 'warning',
      message: `${label} · ${what}${check.page ? ` on ${check.page}` : ''}. ${qaCheckSummary(check) ?? ''}`.trim(),
      featureId,
    };
  });
}

/** Local addresses where an app in development usually runs, as `codedna test` looks for them. */
export const DEV_PORTS = [3000, 3001, 3002, 5173, 4321, 8080] as const;

/** The transit-line hues, as in the web app's parts. Each is a colour this extension contributes. */
export type Hue = 'teal' | 'violet' | 'sky' | 'rose' | 'emerald' | 'amber' | 'slate';
const PART_HUES: readonly Hue[] = ['teal', 'violet', 'sky', 'rose', 'emerald'];
const CALM = new Set(['Behind the scenes', 'Home page', 'Other']);

/** A part's colour: sign-in is amber, the general parts are calm, the app's own parts take turns. */
export function partHue(parts: readonly { title: string }[], title: string): Hue {
  if (title === 'Signing in') return 'amber';
  if (CALM.has(title)) return 'slate';
  const own = parts.filter((part) => part.title !== 'Signing in' && !CALM.has(part.title));
  return PART_HUES[Math.max(0, own.findIndex((part) => part.title === title)) % PART_HUES.length]!;
}

/** Which lane of the map a step runs in: on the screen, on the wire, on the server, or in the data. */
export type Lane = 'screen' | 'wire' | 'server' | 'data';
export const STAGE_LANE: Record<StepStage, Lane> = {
  click: 'screen',
  form: 'screen',
  client: 'screen',
  screen: 'screen',
  request: 'wire',
  response: 'wire',
  server: 'server',
  check: 'server',
  logic: 'server',
  external: 'server',
  database: 'data',
};
