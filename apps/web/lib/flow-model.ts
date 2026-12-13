import { conditionText, defaultChoices, exampleFields, visibleSteps, type Choices, type StepCoverage } from '@codedna/learn-ui';
import type { Branch, DataItem, Feature, Gate, GateKind, QaReport, Step } from '@codedna/shared';
import { storyCoverage } from './coverage';

/**
 * The flow trip: one flow drawn as a trip through files. Each stop is a file (or the database),
 * each link says what travels on it, and sign-in checks are gates with a side exit. Built only
 * from the steps CodeDNA traced; nothing here is run or guessed.
 */

/** Where a stop runs: on the screen (browser), on the server, or in the database. */
export type Layer = 'screen' | 'server' | 'database';

export const LAYER_TEXT: Record<Layer, { label: string; about: string }> = {
  screen: { label: 'Screen', about: 'Runs in the browser: what the person sees and presses.' },
  server: { label: 'Server', about: 'Runs on the server, out of sight.' },
  database: { label: 'Database', about: 'Where the app keeps its data.' },
};

export interface TripStop {
  type: 'stop';
  id: string;
  layer: Layer;
  /** The file, e.g. "app/actions/orders.ts". For the database it is the file that talks to it. */
  path: string;
  /** What this stop is for, in a few plain words, e.g. "The order form". */
  purpose: string;
  /** The traced steps that happen here, in order. */
  steps: Step[];
  /** The worst test result on any of its steps; `untested` when no run reached it. */
  state: StepCoverage;
  /** What went wrong here in the last test, in one sentence. */
  failure?: string;
  /** Steps CodeDNA couldn't follow past. */
  unknown: number;
  /** True when the trip comes back to a file it already passed through. */
  returning?: boolean;
}

export interface TripGate {
  type: 'gate';
  id: string;
  kind: GateKind;
  /** "Signed in?", "Admin only?", "Is it yours?", "Database rules". */
  label: string;
  /** Where the check lives, in words: "in the middleware", "in the layout around this page". */
  where?: string;
  /** The exact check in the code, e.g. "!session"; absent for checks CodeDNA can't see. */
  condition?: string;
  /** The code to show when the gate is tapped. */
  step: Pick<Step, 'id' | 'title' | 'plain' | 'code' | 'confidence'> & { unknownReason?: string };
  /** What a failed check does, e.g. "No → /login" or "No → 403". */
  exit: string;
  /** True for gates CodeDNA can't see into (the database's own rules). */
  unknown?: boolean;
}

export type TripItem = TripStop | TripGate;

/** What travels between two stops, e.g. "sends: email, password". */
export interface TripLink {
  /** Index into `items` of the stop it leaves from. */
  from: number;
  label: string;
}

/**
 * The data names on an arrow, only where there is evidence: read from the code (`fields`), or
 * recorded by the last test (`tested`). Arrows without evidence have no entry.
 */
export interface LinkData {
  /** Field names the code shows travelling here, e.g. ["productId", "quantity"]. */
  fields: string[];
  /** True when the code passes more than CodeDNA could name. */
  more: boolean;
  /** Field names the last test really sent on this arrow. */
  tested?: string[];
}

export interface FlowTrip {
  items: TripItem[];
  /** Labels on the way between stops, keyed by the index of the item they follow. */
  links: Map<number, string>;
  /** The data on each arrow, keyed like `links`; only arrows with evidence are here. */
  data: Map<number, LinkData>;
  gates: TripGate[];
  /** True when a gate (sign-in, role or owner) stands in front of the flow. */
  needsSignIn: boolean;
  /** The roles a flow needs, e.g. ["admin"]. */
  roles: string[];
  /** The flow-level test result message when a run failed without pointing at a step. */
  failure?: string;
}

const SCREEN_STAGES = new Set(['click', 'form', 'client']);
const SERVER_STAGES = new Set(['server', 'response']);
/** A check on who is signed in: `!session`, `!user`, `session === null`, `!currentUser`… */
const SIGN_IN_CONDITION = /(?:^|[!(\s.])(?:session|user|currentUser|userId|auth)\b(?!\s*\.\s*(?:role|id\b))/i;

/** "OrderForm" / "order-form" → "order form". */
const words = (name: string) =>
  name
    .replace(/\.[jt]sx?$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .trim();

/**
 * What a file is for, from where it sits in a Next.js app. Templates only, never generated text:
 * "The /checkout page", "The /api/coupons endpoint", "Server code for orders", "Helper: auth".
 */
export function filePurpose(path: string, layer: Layer): string {
  const parts = path.split('/');
  const file = parts[parts.length - 1] ?? path;
  const route = (end: number) => {
    const segments = parts.slice(parts[0] === 'src' ? 2 : 1, end).filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith('@'));
    return `/${segments.join('/')}`;
  };
  const appAt = parts.indexOf('app');
  if (appAt >= 0 && /^page\.[jt]sx?$/.test(file)) return route(parts.length - 1) === '/' ? 'The home page' : `The ${route(parts.length - 1)} page`;
  if (appAt >= 0 && /^layout\.[jt]sx?$/.test(file)) return `The layout around ${route(parts.length - 1)}`;
  if (appAt >= 0 && /^route\.[jt]s$/.test(file)) return `The ${route(parts.length - 1)} endpoint`;
  if (/^middleware\.[jt]s$/.test(file)) return 'The middleware that runs before every page';
  if (parts.includes('actions') || /actions?\.[jt]s$/.test(file)) return `Server code for ${words(file === 'actions.ts' || file === 'index.ts' ? (parts[parts.length - 2] ?? file) : file)}`;
  if (layer === 'screen' || /\.[jt]sx$/.test(file)) return `The ${words(file)}`;
  return `Helper: ${words(file)}`;
}

/** The test results for one flow: each traced step's colour, and what went wrong where. */
function testedSteps(feature: Feature, report: Pick<QaReport, 'suites'> | undefined) {
  const coverage = storyCoverage(feature, report);
  const failures = new Map<string, string>();
  /** Field names the last test really sent, by the traced request step. */
  const sent = new Map<string, string[]>();
  for (const suite of report?.suites ?? [])
    if (suite.runner === 'flows')
      for (const check of suite.checks)
        if (check.featureId === feature.id)
          for (const step of check.steps ?? []) if (step.featureStepId && step.http?.sent?.length && !sent.has(step.featureStepId)) sent.set(step.featureStepId, step.http.sent);
  let flowFailure: string | undefined;
  for (const suite of report?.suites ?? []) {
    if (suite.runner !== 'flows') continue;
    for (const check of suite.checks) {
      if (check.featureId !== feature.id || check.status !== 'failed' || check.source === 'ai') continue;
      const broken = (check.steps ?? []).find((step) => step.status === 'failed');
      const text = broken?.reason ?? broken?.detail ?? check.detail ?? broken?.label ?? check.title;
      if (broken?.featureStepId) failures.set(broken.featureStepId, failures.get(broken.featureStepId) ?? text);
      else flowFailure ??= text;
    }
  }
  return { coverage, failures, flowFailure, sent };
}

const RANK: Record<StepCoverage, number> = { untested: 0, passed: 1, warning: 2, failed: 3 };

/** The sign-in checks in a flow, each with where a failed check sends the person. */
export function signInGates(feature: Feature): TripGate[] {
  const gates: TripGate[] = [];
  for (const branch of feature.branches) {
    const condition = conditionText(branch);
    if (!SIGN_IN_CONDITION.test(condition)) continue;
    const step = feature.steps.find((item) => item.id === branch.stepId);
    if (!step) continue;
    const exit = exitOf(feature, branch);
    // A check deep inside a helper that only hands back null isn't a gate the person meets.
    if (!exit && step.depth > 2) continue;
    gates.push({ type: 'gate', id: `gate-${branch.id}`, kind: 'signed-in', label: 'Signed in?', condition, step, exit: exit ? `No → ${exit}` : 'No → stops here' });
  }
  return gates;
}

const GATE_LABEL: Record<GateKind, string> = { 'signed-in': 'Signed in?', role: 'Has the role?', owner: 'Is it yours?', database: 'Database rules' };
const SCOPE_TEXT: Record<Gate['scope'], string | undefined> = { flow: undefined, page: 'in the page', layout: 'in the layout around this page', middleware: 'in the middleware, before the page opens', database: undefined };

/** An engine gate (2.1 bundles) as a gate on the trip. */
export function tripGate(gate: Gate, index: number): TripGate {
  const unknown = gate.kind === 'database';
  const label = gate.kind === 'role' && gate.role ? `${gate.role.charAt(0).toUpperCase()}${gate.role.slice(1)} only?` : GATE_LABEL[gate.kind];
  const exit = unknown ? 'CodeDNA can’t see these rules' : gate.onFail.redirect ? `No → ${gate.onFail.redirect}` : gate.onFail.status ? `No → ${gate.onFail.status}` : 'No → stops here';
  const where = SCOPE_TEXT[gate.scope];
  return {
    type: 'gate',
    id: `gate-${index}-${gate.code.path}:${gate.code.highlightLine}`,
    kind: gate.kind,
    label,
    ...(where ? { where } : {}),
    ...(gate.condition ? { condition: gate.condition } : {}),
    step: {
      // The database's rules sit on the step that saves, which is also on the trip: keep their ids apart.
      id: unknown ? `${gate.stepId ?? `gate-${index}`}#rules` : (gate.stepId ?? `gate-${index}`),
      title: label,
      plain: unknown ? 'The database may also check who can do this; CodeDNA can’t see that from the code.' : `${where ? `Checked ${where}. ` : ''}${exit.replace('No → ', 'If not, it goes to ')}.`,
      code: gate.code,
      confidence: gate.confidence,
      ...(unknown ? { unknownReason: 'Rules kept in the database (like row-level security) aren’t in the code CodeDNA reads.' } : {}),
    },
    exit,
    ...(unknown ? { unknown: true } : {}),
  };
}

/** The page a branch sends people to when the check fails, read from a redirect under it. */
function exitOf(feature: Feature, branch: Branch): string | undefined {
  for (const outcome of branch.outcomes) {
    const under = feature.steps.filter((step) => step.when?.some((item) => item.branchId === branch.id && item.outcomeId === outcome.id));
    for (const step of under) {
      const to = /^Sends you to (\S+)/.exec(step.title)?.[1];
      if (to) return to;
    }
  }
  return undefined;
}

/** The layer a step runs in; checks and helpers stay where the trip already is. */
function layerOf(step: Step, current: Layer): Layer {
  if (step.stage === 'database') return 'database';
  if (SCREEN_STAGES.has(step.stage)) return 'screen';
  if (SERVER_STAGES.has(step.stage)) return 'server';
  // Changing what the page shows happens in a component file; a redirect from the server stays there.
  if (step.stage === 'screen' && /\.[jt]sx$/.test(step.code.path) && !/(?:^|\/)(?:api|actions)\//.test(step.code.path)) return 'screen';
  if (current === 'database') return 'server';
  return current;
}

const listed = (items: readonly DataItem[]) => {
  const names = items.filter((item) => item.name !== '…').map((item) => item.name);
  const more = items.some((item) => item.name === '…') || names.length > 5;
  if (!names.length) return 'data CodeDNA couldn’t follow';
  return `${names.slice(0, 5).join(', ')}${more ? ', and more' : ''}`;
};

/** What goes from the screen to the server: the data read from the code, else the form's fields. */
function sendLabel(feature: Feature, request: Step | undefined): string {
  if (request?.data?.out.length) return `sends: ${listed(request.data.out)}`;
  const fields = exampleFields(feature);
  if (fields.length) return `sends: ${fields.slice(0, 5).join(', ')}${fields.length > 5 ? ', …' : ''}`;
  const target = request ? /(?:request to|answers) (\S+)/.exec(request.title)?.[1] : undefined;
  return target ? `sends a request to ${target}` : 'sends the data';
}

/**
 * Build the trip for a flow: the usual path through its steps, grouped into stops by file and
 * layer, with sign-in gates in place and the last test's colours on each stop.
 */
export function flowTrip(feature: Feature, report?: Pick<QaReport, 'suites'>, choices: Choices = {}): FlowTrip {
  // 2.1 bundles carry every gate from the engine; older ones fall back to sign-in checks in the flow.
  const engine = feature.gates?.map(tripGate);
  const gates = engine ?? signInGates(feature);
  const scoped = (scopes: Gate['scope'][]) => (feature.gates ?? []).flatMap((gate, index) => (scopes.includes(gate.scope) ? [{ gate, trip: engine![index]! }] : []));
  // Gates from around the flow come first; a check step is replaced by its gate; the database gate
  // sits just before the step that saves.
  const outer = scoped(['middleware', 'layout', 'page']).map((item) => item.trip);
  const gateAt = new Map<string, TripGate>(scoped(['flow']).flatMap((item) => (item.gate.stepId ? [[item.gate.stepId, item.trip] as const] : [])));
  const before = new Map<string, TripGate>(scoped(['database']).flatMap((item) => (item.gate.stepId ? [[item.gate.stepId, item.trip] as const] : [])));
  if (!engine) for (const gate of gates) gateAt.set(gate.step.id, gate);
  const { coverage, failures, flowFailure, sent } = testedSteps(feature, report);
  const steps = visibleSteps(feature, { ...defaultChoices(feature), ...choices });
  const startLayer: Layer = feature.entryKind === 'route-handler' || feature.entryKind === 'server-action' ? 'server' : 'screen';

  const items: TripItem[] = [...outer];
  const links = new Map<number, string>();
  const data = new Map<number, LinkData>();
  outer.forEach((_, index) => links.set(index, 'yes, carries on'));
  let current: TripStop | undefined;
  let layer: Layer = startLayer;
  let lastRequest: Step | undefined;

  const defaults = defaultChoices(feature);
  /** True when the map shows a gate's other way (its exit), not the way most of the code takes. */
  const exitTaken = (gate: TripGate) => {
    const branch = feature.branches.find((item) => item.stepId === gate.step.id);
    return branch !== undefined && (choices[branch.id] ?? defaults[branch.id]) !== defaults[branch.id];
  };
  const close = () => {
    current = undefined;
  };
  for (const step of steps) {
    const gate = gateAt.get(step.id);
    if (gate) {
      close();
      items.push(gate);
      continue;
    }
    const guard = before.get(step.id);
    if (guard) {
      close();
      items.push(guard);
    }
    const next = layerOf(step, layer);
    if (step.stage === 'request') lastRequest = step;
    if (!current || current.path !== step.code.path || current.layer !== next) {
      const before = items.length - 1;
      const previous = [...items].reverse().find((item): item is TripStop => item.type === 'stop');
      if (previous && before >= 0) {
        const back = items.some((item) => item.type === 'stop' && item.path === step.code.path && item.layer === next);
        const label =
          items[before]?.type === 'gate'
            ? (items[before] as TripGate).unknown
              ? step.data?.in.length
                ? `saves: ${listed(step.data.in)}`
                : 'saves data'
              : exitTaken(items[before] as TripGate)
                ? 'no, takes the exit'
                : 'yes, carries on'
            : previous.layer === 'screen' && next === 'server'
            ? sendLabel(feature, lastRequest)
            : previous.layer === 'server' && next === 'screen'
              ? 'answers'
              : next === 'database'
                ? step.data?.in.length
                  ? `saves: ${listed(step.data.in)}`
                  : /^Reads/.test(step.title)
                    ? 'asks for data'
                    : 'saves data'
                : previous.layer === 'database'
                  ? 'gets the result'
                  : back
                    ? 'goes back'
                    : 'calls';
        // Beside what the code says, what the last test really sent on this arrow.
        const recorded = previous.layer === 'screen' && next === 'server' ? (lastRequest && sent.get(lastRequest.id)) ?? [...sent.values()][0] : undefined;
        links.set(before, recorded ? `${label} · the test sent: ${recorded.slice(0, 6).join(', ')}` : label);
        // The same names as data, for drawing them on the arrow. Only what the code or the test shows.
        const carried = label.startsWith('sends: ') ? lastRequest?.data?.out : label.startsWith('saves: ') ? step.data?.in : undefined;
        const fields = (carried ?? []).filter((item) => item.name !== '…').map((item) => item.name);
        if (fields.length || recorded?.length)
          data.set(before, { fields, more: (carried ?? []).some((item) => item.name === '…'), ...(recorded?.length ? { tested: recorded } : {}) });
      }
      const again = next !== 'database' && items.some((item) => item.type === 'stop' && item.path === step.code.path && item.layer === next);
      const purpose = next === 'database' ? step.title : again ? `Back in ${step.code.path.split('/').pop()}` : filePurpose(step.code.path, next);
      current = { type: 'stop', id: `stop-${items.length}`, layer: next, path: step.code.path, purpose, steps: [], state: 'untested', unknown: 0, ...(again ? { returning: true } : {}) };
      items.push(current);
    }
    current.steps.push(step);
    if (next === 'database' && current.steps.length > 1) current.purpose = `${current.steps.length} database steps`;
    if (step.confidence === 'gap') current.unknown++;
    const state = coverage?.[step.id] ?? 'untested';
    if (RANK[state] > RANK[current.state]) current.state = state;
    const failure = failures.get(step.id);
    if (failure && !current.failure) current.failure = failure;
    layer = next;
  }
  const guarding = gates.filter((gate) => !gate.unknown);
  const roles = [...new Set((feature.gates ?? []).flatMap((gate) => (gate.kind === 'role' && gate.role ? [gate.role] : [])))];
  return { items, links, data, gates, needsSignIn: guarding.length > 0, roles, ...(flowFailure ? { failure: flowFailure } : {}) };
}
