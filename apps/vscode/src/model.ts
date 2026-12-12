import { qaPlanFor, worstStatus, type Feature, type QaCheck, type QaReport, type QaStatus, type StepStage } from '@codedna/shared';

/**
 * What the sidebar shows, worked out from `codedna analyze --json` and `.codedna/qa-report.json`.
 * No `vscode` import here, so it runs in plain tests. The rules match the web app's Home page:
 * the same parts, the same main flows, the same health and the same order.
 */

/** A flow's health in one word. Colour always comes with the word. */
export type Health = 'works' | 'broken' | 'look' | 'reachable' | 'untested';
export const HEALTH_LABEL: Record<Health, string> = { broken: 'Broken', look: 'To look at', works: 'Works', reachable: 'Reachable', untested: 'Not tested' };
const ORDER: Record<Health, number> = { broken: 0, look: 1, works: 2, reachable: 3, untested: 4 };

export interface FlowItem {
  feature: Feature;
  health: Health;
  /** The flow's page in the app: /r/<repo>/flow/<slug>. */
  slug: string;
  /** The same button drawn more than once on a page (a desktop and a mobile menu) is one flow. */
  places: number;
}
export interface PartItem {
  title: string;
  flows: FlowItem[];
}

/** Something a person sets out to do: not a plain link, not a small detail. */
export const isMain = (feature: Feature) => feature.importance !== 'detail' && feature.entryKind !== 'link';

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

export function healthOf(feature: Feature, checks: ReadonlyMap<string, QaCheck>): Health {
  const plan = qaPlanFor(feature);
  if (plan.unavailable) return 'untested';
  const ran = plan.cases.map((item) => checks.get(`flow:${feature.id}:${item.kind}`)?.status).filter((status): status is QaStatus => !!status);
  if (!ran.some((status) => status !== 'skipped')) return 'untested';
  const worst = worstStatus(ran);
  if (worst === 'failed') return 'broken';
  if (worst === 'warning') return 'look';
  if (checks.get(`flow:${feature.id}:happy-path`)?.status === 'passed') return 'works';
  return checks.get(`flow:${feature.id}:reach`)?.status === 'passed' ? 'reachable' : 'untested';
}

/** Every main flow, by part of the app, in the analysis' order, broken ones first within a part. */
export function flowTree(features: readonly Feature[], report?: QaReport, includeOtherControls = false): PartItem[] {
  const checks = flowChecks(report);
  const parts: PartItem[] = [];
  const seen = new Map<string, FlowItem>();
  for (const feature of features) {
    if (!isMain(feature) && !(includeOtherControls && ['link', 'form-action', 'event-handler'].includes(feature.entryKind))) continue;
    const title = feature.section ?? feature.area ?? 'Your app';
    let part = parts.find((item) => item.title === title);
    if (!part) parts.push((part = { title, flows: [] }));
    const key = `${title}|${feature.title}|${feature.pageTitle ?? feature.page ?? ''}`;
    const twin = seen.get(key);
    if (twin) {
      twin.places++;
      continue;
    }
    const item: FlowItem = { feature, health: healthOf(feature, checks), slug: featureSlug(feature.key), places: 1 };
    seen.set(key, item);
    part.flows.push(item);
  }
  for (const part of parts) part.flows.sort((a, b) => ORDER[a.health] - ORDER[b.health]);
  return parts.filter((part) => part.flows.length);
}

/** "3 work · 1 broken", for the sidebar's header. */
export function healthSummary(parts: readonly PartItem[]): string {
  const counts: Record<Health, number> = { works: 0, broken: 0, look: 0, reachable: 0, untested: 0 };
  for (const part of parts) for (const flow of part.flows) counts[flow.health]++;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const said = [counts.broken && `${counts.broken} broken`, counts.look && `${counts.look} to look at`, counts.works && `${counts.works} work`, counts.reachable && `${counts.reachable} reachable`].filter(Boolean);
  return `${total} ${total === 1 ? 'flow' : 'flows'}${said.length ? ` · ${said.join(' · ')}` : counts.untested ? ' · not tested yet' : ''}`;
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

/** The command that runs CodeDNA: the user's setting, or the published package through npx. */
export const DEFAULT_COMMAND = 'npx --yes codedna-cli@1';
export const cliCommand = (setting: string | undefined) => setting?.trim() || DEFAULT_COMMAND;

/** A place in the app's code, relative to the app folder; lines count from 1. */
export interface CodePlace {
  path: string;
  line: number;
  endLine: number;
}

const placeOf = (code: { path: string; highlightLine: number; highlightEndLine?: number }): CodePlace => ({ path: code.path, line: code.highlightLine, endLine: code.highlightEndLine ?? code.highlightLine });

/** Where a check went wrong in the code: the step that failed, else where the flow starts. */
export function failurePlace(check: QaCheck, feature: Feature): CodePlace {
  const bad = check.steps?.find((step) => (step.status === 'failed' || step.status === 'warning') && step.featureStepId);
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
      if ((check.status !== 'failed' && check.status !== 'warning') || !check.featureId || !byId.has(check.featureId)) continue;
      const seen = worst.get(check.featureId);
      if (!seen || (seen.status === 'warning' && check.status === 'failed')) worst.set(check.featureId, check);
    }
  }
  return [...worst].map(([featureId, check]) => {
    const feature = byId.get(featureId)!;
    const what = check.journeyId ? `journey “${check.title}”` : `“${feature.title}”`;
    return {
      ...failurePlace(check, feature),
      severity: check.status === 'failed' ? 'error' : 'warning',
      message: `${check.status === 'failed' ? 'Broken' : 'To look at'}: ${what}${check.page ? ` on ${check.page}` : ''}. ${check.detail ?? ''}`.trim(),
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
