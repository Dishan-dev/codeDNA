import type { CodeRef, ConceptId, Feature } from './analysis.js';
import type { ChoiceOption } from './learning.js';
import { isAiSuspicion, type QaCheck, type QaReport } from './qa.js';
import { ruleText } from './qa-plan.js';

/**
 * A bug the QA run found, turned into a mini-lesson: what happened, the idea behind it, the line
 * to look at, how such bugs are fixed, and one question to check it sank in. Written from fixed
 * templates (never generated), so it is the same every time for the same report.
 */
export interface BugLesson {
  /** The check it came from. */
  id: string;
  featureId?: string;
  severity: 'failed' | 'warning';
  title: string;
  whatHappened: string;
  /** The idea behind the bug, in beginner words. */
  why: string;
  conceptId: ConceptId;
  /** Where to look in the code, when CodeDNA traced it. */
  code?: CodeRef;
  fix: string;
  question: { prompt: string; options: ChoiceOption[]; answerId: string; explanation: string };
}

type Kind = 'crash' | 'server-error' | 'accepted-bad-data' | 'no-feedback' | 'double-send' | 'duplicate' | 'signed-out' | 'wrong-page' | 'page-broken';

const FIXES: Record<Kind, { concept: ConceptId; why: string; fix: string; short: string }> = {
  crash: {
    concept: 'component',
    why: 'A component threw an error while drawing the page, so React stopped showing it. This usually happens when the code uses a value that isn’t there yet, like reading `.name` of something still empty.',
    fix: 'Make the component cope with missing values (`user?.name`, a loading state) and catch errors from work that can fail.',
    short: 'Handle missing values before using them',
  },
  'server-error': {
    concept: 'server-action',
    why: 'The server code ran into an error it didn’t catch, so it answered with a 500 instead of a helpful message. Unexpected input is the usual cause.',
    fix: 'Check the input first and catch errors, so the server answers with a clear message (and a 400) instead of crashing.',
    short: 'Check input on the server and catch errors',
  },
  'accepted-bad-data': {
    concept: 'validation',
    why: 'The app saved data it should have refused. Checks in the browser can be skipped, so the server has to check the data itself before using it.',
    fix: 'Validate on the server before saving (for example a zod schema with `.min()` and `.email()`), and send back a message when it fails.',
    short: 'Validate the data on the server before saving',
  },
  'no-feedback': {
    concept: 'conditional-rendering',
    why: 'Something went wrong (or was refused), but nothing on the screen said so. The person is left guessing. Showing a message is conditional rendering: draw it only when there is an error.',
    fix: 'Show the error the server sends back, e.g. `{state?.error && <p role="alert">{state.error}</p>}`.',
    short: 'Show the error message on the screen',
  },
  'double-send': {
    concept: 'state',
    why: 'Pressing twice sent the form twice. The button stayed clickable while the first request was still on its way.',
    fix: 'Keep a “sending” state and disable the button until the answer comes back (with forms: `useFormStatus().pending`).',
    short: 'Disable the button while it sends',
  },
  duplicate: {
    concept: 'database',
    why: 'The same details were saved twice. Nothing in the code or the database said they must be unique.',
    fix: 'Add a unique rule in the database (like `@unique` on email) and check for an existing record before creating one, with a clear message.',
    short: 'Make the data unique and check before creating',
  },
  'signed-out': {
    concept: 'authentication',
    why: 'Someone who isn’t signed in could do this. Hiding a button isn’t enough: anyone can send the request directly, so the server must check who is asking.',
    fix: 'Check the session at the top of the server code and send signed-out people to sign in (or answer 401).',
    short: 'Check the session on the server first',
  },
  'wrong-page': {
    concept: 'navigation',
    why: 'After the action, the app went somewhere other than where its own code says it should go.',
    fix: 'Check the `redirect()` or `router.push()` target, and that nothing else changes the page first.',
    short: 'Check where the code sends people next',
  },
  'page-broken': {
    concept: 'navigation',
    why: 'The page itself didn’t open properly: it answered with an error code or crashed while loading.',
    fix: 'Open the page yourself, look at the server log for the error, and make sure the data it loads can be missing.',
    short: 'Fix the page’s own loading error',
  },
};

function kindOf(check: QaCheck & { runner?: string }): Kind | undefined {
  const detail = check.detail ?? '';
  const failedStep = check.steps?.find((step) => step.status === 'failed' || step.status === 'warning');
  if (/crash/i.test(detail)) return 'crash';
  if (failedStep?.kind === 'open' && check.status === 'failed') return 'page-broken';
  if (/server (?:failed|answered with an error)|didn’t get an answer/i.test(`${detail} ${failedStep?.detail ?? ''}`)) return 'server-error';
  switch (check.caseKind) {
    case 'double-submit':
      return check.status === 'warning' || check.status === 'failed' ? 'double-send' : undefined;
    case 'duplicate':
      return 'duplicate';
    case 'signed-out':
      return 'signed-out';
    case 'empty':
    case 'wrong-format':
    case 'boundary':
      return /accepted/i.test(detail) ? 'accepted-bad-data' : /no message|nothing happened/i.test(detail) ? 'no-feedback' : undefined;
    case 'happy-path':
      if (/went to/i.test(detail)) return 'wrong-page';
      if (/no message said why|nothing was sent/i.test(`${detail} ${failedStep?.detail ?? ''}`)) return 'no-feedback';
      return undefined;
    default:
      return check.runner === 'walk' || check.id.startsWith('walk:') ? 'page-broken' : undefined;
  }
}

/** Where to look: the step that failed, or the line the bug is about. */
function codeFor(kind: Kind, check: QaCheck, feature?: Feature): CodeRef | undefined {
  if (!feature) return undefined;
  const failed = check.steps?.find((step) => (step.status === 'failed' || step.status === 'warning') && step.featureStepId);
  const byId = failed ? feature.steps.find((step) => step.id === failed.featureStepId) : undefined;
  const find = (test: (step: Feature['steps'][number]) => boolean) => feature.steps.find(test)?.code;
  if (kind === 'accepted-bad-data') return feature.rules?.[0]?.code ?? find((step) => step.concepts.includes('validation')) ?? find((step) => step.stage === 'server') ?? byId?.code;
  if (kind === 'signed-out') return find((step) => step.concepts.includes('authentication')) ?? find((step) => step.stage === 'server') ?? byId?.code;
  if (kind === 'duplicate') return find((step) => step.stage === 'database') ?? byId?.code;
  if (kind === 'double-send') return feature.steps[0]?.code;
  if (kind === 'no-feedback') return find((step) => step.stage === 'response') ?? feature.steps[0]?.code;
  return byId?.code ?? feature.entry;
}

const TITLES: Record<Kind, (what: string) => string> = {
  crash: (what) => `${what} crashes the page`,
  'server-error': (what) => `${what} makes the server fail`,
  'accepted-bad-data': (what) => `${what} accepts data it should refuse`,
  'no-feedback': (what) => `${what} gives no feedback`,
  'double-send': (what) => `${what} sends twice on a double press`,
  duplicate: (what) => `${what} saves the same details twice`,
  'signed-out': (what) => `${what} works without signing in`,
  'wrong-page': (what) => `${what} ends on the wrong page`,
  'page-broken': (what) => `${what} doesn’t open cleanly`,
};

/** A small hash for stable option order. */
const order = (text: string) => [...text].reduce((total, char) => (total * 31 + char.charCodeAt(0)) >>> 0, 7);

export function bugLessonFor(check: QaCheck & { runner?: string }, feature?: Feature): BugLesson | undefined {
  if (isAiSuspicion(check, check.runner)) return undefined;
  if (check.status !== 'failed' && check.status !== 'warning') return undefined;
  const kind = kindOf(check);
  if (!kind) return undefined;
  const info = FIXES[kind];
  const what = feature?.title ?? check.page ?? check.title;
  const rule = kind === 'accepted-bad-data' ? feature?.rules?.find((item) => item.kind !== 'required') ?? feature?.rules?.[0] : undefined;
  const code = codeFor(kind, check, feature);
  // The right fix and two others, in a fixed shuffled order.
  const others = (Object.keys(FIXES) as Kind[]).filter((item) => item !== kind && FIXES[item].concept !== info.concept);
  const picks = [kind, others[order(check.id) % others.length]!, others[(order(check.id) + 3) % others.length]!].filter((item, index, list) => list.indexOf(item) === index);
  const options = picks.map((item) => ({ id: item, label: FIXES[item].short })).sort((a, b) => order(`${check.id}${a.id}`) - order(`${check.id}${b.id}`));
  return {
    id: check.id,
    ...(check.featureId ? { featureId: check.featureId } : {}),
    severity: check.status,
    title: TITLES[kind](what),
    whatHappened: [check.detail, check.expected ? `It should have: ${check.expected.replace(/\.$/, '')}.` : undefined].filter(Boolean).join(' '),
    why: info.why + (rule ? ` Your code already has a rule (${ruleText(rule)}), so check that it runs on the server before anything is saved.` : ''),
    conceptId: info.concept,
    ...(code ? { code } : {}),
    fix: info.fix,
    question: {
      prompt: `What would stop “${TITLES[kind](what).toLowerCase()}” from happening again?`,
      options,
      answerId: kind,
      explanation: info.fix,
    },
  };
}

/** Every bug lesson in a report, worst first, one per check. */
export function bugLessonsFrom(report: Pick<QaReport, 'suites'> | undefined, features: readonly Feature[]): BugLesson[] {
  if (!report) return [];
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const lessons: BugLesson[] = [];
  for (const suite of report.suites)
    for (const check of suite.checks) {
      const lesson = bugLessonFor({ ...check, runner: suite.runner }, check.featureId ? byId.get(check.featureId) : undefined);
      if (lesson) lessons.push(lesson);
    }
  return lessons.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'failed' ? -1 : 1));
}
