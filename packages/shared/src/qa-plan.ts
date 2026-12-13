import type { Feature, Step, ValidationRule } from './analysis.js';
import type { QaCaseKind, QaStepKind } from './qa.js';

/**
 * The QA plan for one feature, worked out from the traced code alone (pure and deterministic, so
 * the CLI that runs it and the page that shows it always agree). It says how a person starts the
 * flow, which cases to try, and what the code says should happen in each.
 */
export interface QaTrigger {
  verb: 'click' | 'press' | 'type';
  /** The label as traced; may end in "…" when it was shortened. */
  label: string;
  role: 'button' | 'link' | 'textbox';
}

export interface QaCasePlan {
  kind: QaCaseKind;
  title: string;
  /** What should happen, from the code, in plain words. */
  expected: string;
  /** True when the case sends data or clicks, so it only runs with the learner's say-so. */
  acts: boolean;
}

/** What kind of flow it is, as a person would say it. Shapes which cases make sense. */
export type QaFlowKind = 'signup' | 'login' | 'checkout' | 'contact' | 'profile' | 'search' | 'create' | 'other';
export const QA_FLOW_KIND_LABELS: Record<QaFlowKind, string> = {
  signup: 'Sign up',
  login: 'Log in',
  checkout: 'Checkout',
  contact: 'Contact form',
  profile: 'Profile',
  search: 'Search',
  create: 'Create something',
  other: 'Other',
};

export interface QaExpectations {
  /** A request the flow should send, from a traced API call, e.g. POST /api/coupons. */
  request?: { method?: string; path?: string };
  /** The flow sends data to the server (server action, API call, database write). */
  sendsData: boolean;
  /** Pages the flow may end on: redirects and navigations in the code. `*` stands for a value. */
  destinations: string[];
  /** Checks the code makes on the data, e.g. "if (!parsed.success)". */
  checks: string[];
  /** Rules the code puts on the data (schemas and guards), with the line that says so. */
  rules: ValidationRule[];
  /** The flow checks who is signed in before it does its work. */
  needsSignIn: boolean;
  flowKind: QaFlowKind;
}

export interface QaPlan {
  featureId: string;
  /** Why this flow can't be tested in a browser by itself; absent when it can. */
  unavailable?: string;
  page?: string;
  trigger?: QaTrigger;
  /** form: has fields to fill; click: a button; link: goes somewhere. */
  shape: 'form' | 'click' | 'link' | 'type' | 'none';
  expectations: QaExpectations;
  cases: QaCasePlan[];
}

const DEEP_CASES: ReadonlySet<QaCaseKind> = new Set<QaCaseKind>([
  'mobile-reach', 'mobile-happy-path', 'server-error', 'server-timeout', 'offline', 'refresh-midway',
  'back-after-submit', 'deep-link', 'whitespace-only', 'negative-zero-decimal',
]);

export const isDeepQaCase = (kind: QaCaseKind): boolean => DEEP_CASES.has(kind);

/** What the person uses to start a feature, read from its first step ("You press “Save”"). */
export function qaTriggerOf(feature: Pick<Feature, 'steps' | 'entryKind'>): QaTrigger | undefined {
  const first = feature.steps[0]?.title ?? '';
  const match = /^You (click|press|double-click|type in) “(.+)”$/.exec(first);
  if (!match) return undefined;
  const verb = match[1] === 'press' ? 'press' : match[1] === 'type in' ? 'type' : 'click';
  return { verb, label: match[2]!, role: verb === 'type' ? 'textbox' : feature.entryKind === 'link' ? 'link' : 'button' };
}

/** Actions a run never takes: they can't be undone or end the session. */
const DESTRUCTIVE = /\b(?:delete|remove|erase|destroy|pay|purchase|checkout|transfer|withdraw|send money|log ?out|sign ?out|deactivate|suspend|cancel|approve|reject|reset)\b/i;
/** A link only opens a page, so it is never destructive, even one called "Go to checkout". */
export const isDestructiveFlow = (feature: Pick<Feature, 'title'> & Partial<Pick<Feature, 'entryKind'>>, trigger?: QaTrigger) => feature.entryKind !== 'link' && DESTRUCTIVE.test(`${feature.title} ${trigger?.label ?? ''}`);

/** "/orders/${…}" → "/orders/*": a destination with a value the code fills in. */
const pattern = (target: string) => target.replace(/\$\{[^}]*\}|\[[^\]]+\]/g, '*').replace(/\s.*$/, '');

const KINDS: [QaFlowKind, RegExp][] = [
  ['signup', /\b(?:sign ?up|register|create (?:an )?account|join)\b/i],
  ['login', /\b(?:log ?in|sign ?in)\b/i],
  ['checkout', /\b(?:checkout|place order|pay|purchase)\b/i],
  ['contact', /\b(?:contact|send (?:a )?message|feedback|enquir|inquir|support)\b/i],
  ['profile', /\b(?:profile|account settings|settings)\b/i],
  ['search', /\b(?:search|find|filter|look ?up)\b/i],
];

/** Sign up, log in, checkout…: read from the feature's name, its button and its page. */
export function qaFlowKindOf(feature: Pick<Feature, 'title' | 'page' | 'steps' | 'effects'>): QaFlowKind {
  const text = `${feature.title} ${qaTriggerOf({ steps: feature.steps, entryKind: 'event-handler' })?.label ?? ''} ${feature.page ?? ''}`;
  for (const [kind, pattern] of KINDS) if (pattern.test(text)) return kind;
  if (feature.effects.some((effect) => effect.kind === 'db-write')) return 'create';
  return 'other';
}

/** "“quantity” must be at least 1": a rule in plain words. */
export function ruleText(rule: ValidationRule): string {
  const field = rule.field ? `“${rule.field}”` : 'the value';
  switch (rule.kind) {
    case 'required':
      return `${field} is required`;
    case 'min-length':
      return `${field} needs at least ${rule.value} character${rule.value === 1 ? '' : 's'}`;
    case 'max-length':
      return `${field} can have at most ${rule.value} characters`;
    case 'min':
      return `${field} must be at least ${rule.value}`;
    case 'max':
      return `${field} must be at most ${rule.value}`;
    case 'email':
      return `${field} must be an email address`;
    case 'url':
      return `${field} must be a link`;
    case 'pattern':
      return `${field} must match a pattern`;
    case 'integer':
      return `${field} must be a whole number`;
  }
}

/** Rules with a limit a test can step just past: lengths and number ranges. */
export const boundaryRules = (rules: readonly ValidationRule[]) =>
  rules.filter((rule) => rule.value !== undefined && (rule.kind === 'min-length' ? rule.value > 1 : rule.kind === 'max-length' || rule.kind === 'min' || rule.kind === 'max'));

const listRules = (rules: readonly ValidationRule[], max = 2) => rules.slice(0, max).map(ruleText).join(' and ');

export function expectationsOf(feature: Feature): QaExpectations {
  const api = feature.effects.find((effect) => effect.kind === 'api-call');
  const apiMatch = api ? /^(?:API\s+)?(GET|POST|PUT|PATCH|DELETE)\s+(\S+)/i.exec(api.label) : null;
  const sendsData = feature.entryKind === 'form-action' || feature.effects.some((effect) => effect.kind === 'db-write' || effect.kind === 'email' || effect.kind === 'payment' || (effect.kind === 'api-call' && !/^(?:API\s+)?GET\b/i.test(effect.label))) || feature.steps.some((step) => step.stage === 'request');
  const destinations = feature.effects.filter((effect) => effect.kind === 'redirect' || effect.kind === 'navigation').map((effect) => pattern(effect.label.replace(/^(?:redirects to|opens|goes to)\s+/i, '')));
  const checks = feature.branches.map((branch) => branch.condition.replace(/^if\s*\(|\)\s*$/g, '').trim()).filter((condition) => condition.length <= 80);
  const needsSignIn = feature.steps.some((step) => step.stage === 'check' && step.concepts.includes('authentication')) || checks.some((check) => /^!/.test(check) && SIGN_IN.test(check));
  return {
    ...(apiMatch ? { request: { method: apiMatch[1]!.toUpperCase(), ...(apiMatch[2]!.startsWith('/') ? { path: pattern(apiMatch[2]!) } : {}) } } : {}),
    sendsData,
    destinations: [...new Set(destinations)],
    checks,
    rules: feature.rules ?? [],
    needsSignIn,
    flowKind: qaFlowKindOf(feature),
  };
}

/** Conditions that check the data: a schema, a required field, a length, a missing value. */
const VALIDATES = /safeParse|\bparse\b|\.success\b|validat|required|isValid|\.length|\.test\(|^!|\berrors?\b/;
/** Checks about who is signed in, not about the form's data. */
const SIGN_IN = /token|session|user|auth|logged|signed/i;

export const isParameterizedPage = (page: string): boolean => /\[[^/]+\]/.test(page);

/** The plan for one feature: start page, trigger, cases and what each should do. */
type QaPlanOptions = { page?: string; discoverPage?: boolean; deep?: boolean };

export function qaPlanFor(feature: Feature, options: QaPlanOptions = {}): QaPlan {
  const plan = planFor(feature, options);
  return options.deep ? { ...plan, cases: [...plan.cases, ...deeperCases(plan)] } : plan;
}

function deeperCases(plan: QaPlan): QaCasePlan[] {
  if (plan.unavailable) return [];
  const cases: QaCasePlan[] = [{ kind: 'mobile-reach', title: 'Reachable on a phone', expected: 'The control is visible and usable on an iPhone 13, with no horizontal scrolling.', acts: false }];
  const happy = plan.cases.find((item) => item.kind === 'happy-path');
  if (happy) cases.push({ ...happy, kind: 'mobile-happy-path', title: 'Works on a phone' });
  if (plan.expectations.request?.path && plan.expectations.request.method && ['form', 'click'].includes(plan.shape)) {
    cases.push(
      { kind: 'server-error', title: 'Server error', expected: 'The app shows an error and stops loading when its request returns HTTP 500.', acts: true },
      { kind: 'server-timeout', title: 'Server times out', expected: 'The app shows an error and stops loading when its request times out.', acts: true },
      { kind: 'offline', title: 'Connection goes offline', expected: 'The app shows an error and stops loading when it loses its connection.', acts: true },
    );
  }
  if (plan.shape === 'form') {
    cases.push(
      { kind: 'refresh-midway', title: 'Refresh while filling in the form', expected: 'The page reloads and the form can still be used.', acts: true },
      { kind: 'back-after-submit', title: 'Go back after submitting', expected: 'Going back returns to the form without submitting again.', acts: true },
      { kind: 'whitespace-only', title: 'Whitespace in a required field', expected: 'Blank-looking input is refused with a visible message.', acts: true },
      { kind: 'negative-zero-decimal', title: 'Negative, zero, and decimal numbers', expected: 'Each number is handled without a crash and respects the field’s limits.', acts: true },
    );
  }
  if (plan.expectations.destinations.length) cases.push({ kind: 'deep-link', title: 'Open the destination directly', expected: 'The destination opens on its own or asks you to sign in.', acts: false });
  return cases;
}

function planFor(feature: Feature, options: QaPlanOptions): QaPlan {
  const trigger = qaTriggerOf(feature);
  const expectations = expectationsOf(feature);
  const page = options.page ?? feature.page;
  const base = { featureId: feature.id, expectations, ...(trigger ? { trigger } : {}), ...(page ? { page } : {}) };
  const none = (unavailable: string): QaPlan => ({ ...base, unavailable, shape: 'none', cases: [] });
  if (feature.entryKind === 'route-handler' || feature.entryKind === 'server-action') return none('It runs on the server with no button of its own; it is tested through the flows that call it.');
  if (!page) return none('CodeDNA doesn’t know which page it is on.');
  if (page.includes('(') || (page.includes('[') && !(options.discoverPage && isParameterizedPage(page)))) return none(`Its page (${page}) needs a value, like an id, that a test can’t pick by itself yet.`);
  if (!trigger) return none('CodeDNA couldn’t tell which button or link starts it.');
  if (trigger.verb === 'type') return { ...base, shape: 'type', cases: [{ kind: 'reach', title: 'The field is there', expected: `The “${trigger.label}” field is on ${page}.`, acts: false }] };

  const reach: QaCasePlan = { kind: 'reach', title: 'It can be reached', expected: `“${trigger.label}” is on ${page}.`, acts: false };
  if (feature.entryKind === 'link') {
    const to = expectations.destinations[0];
    // Following a link only opens a page, so even a look-only run tries it.
    return { ...base, shape: 'link', cases: [reach, { kind: 'happy-path', title: 'The link works', expected: to ? `It opens ${to} without errors.` : 'It opens a page without errors.', acts: false }] };
  }
  const outcome = expectations.request
    ? `It sends ${expectations.request.method ?? 'a request'}${expectations.request.path ? ` to ${expectations.request.path}` : ''} and the server answers without an error`
    : expectations.sendsData
      ? 'It sends the data to the server and the server answers without an error'
      : 'It runs without errors';
  const lands = expectations.destinations.length ? `, then shows ${expectations.destinations.join(' or ')}` : '';
  // The sign-in check closest to the feature itself (`!session` in the action, not `!token` deep in a helper).
  const depthOf = (branch: Feature['branches'][number]) => feature.steps.find((step) => step.id === branch.stepId)?.depth ?? 0;
  const signIn = [...feature.branches]
    .sort((a, b) => depthOf(a) - depthOf(b))
    .map((branch) => branch.condition.replace(/^if\s*\(|\)\s*$/g, '').trim())
    .find((check) => /^!/.test(check) && SIGN_IN.test(check));
  const signedOut: QaCasePlan[] = expectations.needsSignIn
    ? [{ kind: 'signed-out', title: 'Not signed in', expected: `Without signing in it should send you to sign in or refuse, never do the work.${signIn ? ` The code checks “${signIn}”.` : ''}`, acts: true }]
    : [];
  if (trigger.verb !== 'press') return { ...base, shape: 'click', cases: [reach, { kind: 'happy-path', title: 'Clicking it works', expected: `${outcome}${lands}.`, acts: true }, ...signedOut] };

  // Prefer the rules read from the code; then checks on the data; a bare "!value" counts only when it isn't about sign-in.
  const strong = expectations.checks.filter((check) => VALIDATES.test(check) && !/^!/.test(check));
  const checked = strong.length ? strong : expectations.checks.filter((check) => /^!/.test(check) && !SIGN_IN.test(check));
  const rules = expectations.rules;
  const required = rules.filter((rule) => rule.kind === 'required');
  const formats = rules.filter((rule) => rule.kind === 'email' || rule.kind === 'url' || rule.kind === 'integer' || rule.kind === 'pattern');
  const limits = boundaryRules(rules);
  const because = required.length ? ` The code says ${listRules(required)}.` : checked.length ? ` The code checks ${checked.slice(0, 2).map((check) => `“${check}”`).join(' and ')}.` : '';
  const savesSomething = expectations.flowKind === 'signup' || expectations.flowKind === 'contact' || feature.effects.some((effect) => effect.kind === 'db-write');
  const duplicate: QaCasePlan[] = savesSomething
    ? [
        {
          kind: 'duplicate',
          title: 'Same details again',
          expected:
            expectations.flowKind === 'signup'
              ? 'Signing up twice with the same email should be refused with a clear message (like “already registered”).'
              : 'Sending exactly the same details a second time should be refused or handled, not saved twice by accident.',
          acts: true,
        },
      ]
    : [];
  return {
    ...base,
    shape: 'form',
    cases: [
      reach,
      { kind: 'happy-path', title: 'Filled in properly', expected: `${outcome}${lands}.`, acts: true },
      { kind: 'empty', title: 'Sent empty', expected: `It should stop and say what’s missing, not send empty data.${because}`, acts: true },
      { kind: 'wrong-format', title: 'Wrong formats', expected: formats.length ? `It should refuse a wrong format and say why: the code says ${listRules(formats)}.` : 'Fields like email or number should refuse a wrong format and say why.', acts: true },
      {
        kind: 'boundary',
        title: 'Just past the limits',
        expected: limits.length ? `A value just past the limit should be refused with a message: the code says ${listRules(limits)}.` : 'A value just past a field’s own limit (its min, max or max length) should be refused with a message.',
        acts: true,
      },
      { kind: 'too-long', title: 'Very long text', expected: 'Very long text should be refused or handled — never crash the page or the server.', acts: true },
      { kind: 'emoji-unicode', title: 'Emoji and other alphabets', expected: 'Emoji and non-English letters should be handled without errors.', acts: true },
      { kind: 'double-submit', title: 'Pressed twice', expected: 'Pressing twice quickly should send once.', acts: true },
      ...duplicate,
      ...signedOut,
    ],
  };
}

/** The traced step a browser step matches: where to look in the code when that step fails. */
export function featureStepFor(feature: Pick<Feature, 'steps'>, kind: QaStepKind): Step | undefined {
  const find = (...stages: Step['stage'][]) => feature.steps.find((step) => stages.includes(step.stage));
  switch (kind) {
    case 'find':
    case 'press':
    case 'fill':
      return feature.steps[0];
    case 'request':
      return find('request', 'external');
    case 'server':
      return find('server', 'database', 'external');
    case 'result':
      return [...feature.steps].reverse().find((step) => step.stage === 'screen' || step.stage === 'response');
    default:
      return undefined;
  }
}
