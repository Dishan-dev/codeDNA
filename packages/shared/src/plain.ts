import type { DataItem, Feature, FileLayer, Step } from './analysis.js';
import type { QaCheck, QaStepResult } from './qa.js';

/**
 * Plain words without AI: sentences put together from facts the engine found (file summaries) and
 * from patterns every developer meets (the causes of common failures). Free, the same for every
 * visitor, and never more than the facts say.
 */

const MAX_ACTIONS = 4;
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
/** "an admin", "a moderator". */
const article = (word: string) => `${/^[aeio]/i.test(word) ? 'an' : 'a'} ${word}`;

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const SOURCE_WORDS: Record<DataItem['from'], string> = { form: 'from the form', body: 'from the request', url: 'from the page address', args: 'when it is called', props: 'from the page around it', db: 'from the database' };

/** "takes productId and quantity from the form". */
function takesClause(items: readonly DataItem[]): string | undefined {
  const named = items.filter((item) => item.name !== '…' && item.from !== 'db');
  if (!named.length) return undefined;
  const groups = new Map<DataItem['from'], string[]>();
  for (const item of named) groups.set(item.from, [...(groups.get(item.from) ?? []), item.name]);
  const parts = [...groups.entries()].map(([from, names]) => `${listWords([...new Set(names)].slice(0, 4))} ${SOURCE_WORDS[from]}`);
  return `takes ${listWords(parts)}`;
}

/** What one step does, in words that fit after "It …"; undefined for steps that say nothing new. */
function actionOf(step: Step, gateExits: ReadonlySet<string>): string | undefined {
  const title = step.title;
  if (step.stage === 'click' || step.stage === 'form') {
    const quoted = /“([^”]+)”/.exec(title)?.[1];
    if (!quoted) return undefined;
    return `has the “${quoted}” ${step.stage === 'form' ? 'form' : /\btype in\b/i.test(title) ? 'box' : /\bclick\b.*link|^You open\b/i.test(title) ? 'link' : 'button'}`;
  }
  if (step.stage === 'database') return lower(title.replace(/ from the database$/, ''));
  const to = /^Sends you to (\S+)/.exec(title)?.[1];
  if (to) return gateExits.has(to) ? undefined : `sends you to ${to}`;
  if (/^Refreshes /.test(title)) return `refreshes ${title.slice('Refreshes '.length)}`;
  if (/^Sends a \w+ request to /.test(title)) return lower(title);
  if (/^Checks the data with /.test(title)) return `checks the data with ${title.slice('Checks the data with '.length)}`;
  if (/^Updates .+ on the screen$/.test(title)) return lower(title);
  // "Sends back an answer" is how most server code ends, often on an error path: it says nothing new.
  if (title === 'Sends back an answer') return undefined;
  if (title === 'Sends the data to the server') return 'sends it to the server';
  if (/^(?:Sends|Takes|Starts signing|Signs you out)/.test(title)) return lower(title);
  return undefined;
}

/**
 * One or two sentences on what a file does, put together from the engine's facts: what it takes
 * in, the checks it makes, what it saves or reads, where it sends you, and the flows it is in.
 */
export function composeFileSummary(path: string, features: readonly Feature[], layer: FileLayer): string | undefined {
  const flows = features.filter((feature) => feature.steps.some((step) => step.code.path === path));
  if (!flows.length) return undefined;
  const ordered = [...flows].sort((a, b) => (a.importance === 'detail' ? 1 : 0) - (b.importance === 'detail' ? 1 : 0));
  const steps = ordered.flatMap((feature) => feature.steps.filter((step) => step.code.path === path));
  const gates = ordered.flatMap((feature) => (feature.gates ?? []).filter((gate) => gate.code.path === path && gate.kind !== 'database'));
  const exits = new Set(gates.flatMap((gate) => (gate.onFail.redirect ? [gate.onFail.redirect] : [])));

  const actions: string[] = [];
  const add = (text: string | undefined) => {
    if (text && !actions.includes(text) && actions.length < MAX_ACTIONS) actions.push(text);
  };
  const takes = takesClause(steps.flatMap((step) => step.data?.in ?? []));
  for (const gate of gates) {
    const exit = gate.onFail.redirect ? ` (if not, it sends you to ${gate.onFail.redirect})` : gate.onFail.status ? ` (if not, it answers ${gate.onFail.status})` : '';
    add(gate.kind === 'signed-in' ? `checks you’re signed in${exit}` : gate.kind === 'role' ? `checks you’re ${gate.role ? article(gate.role) : 'allowed'}${exit}` : `checks it’s yours${exit}`);
  }
  for (const step of steps) add(actionOf(step, exits));
  if (!takes && !actions.length) return undefined;

  const clauses = [...(takes ? [takes] : []), ...actions];
  const names = [...new Set(ordered.map((feature) => feature.title))];
  const quote = (name: string) => (name.includes('“') ? name : `“${name}”`);
  const used = names.length === 1 ? `Part of ${quote(names[0]!)}.` : `Used in ${names.length} flows: ${listWords(names.slice(0, 3).map(quote))}${names.length > 3 ? ' and more' : ''}.`;
  const where = layer === 'screen' ? 'On the screen, it' : layer === 'server' ? 'On the server, it' : 'It';
  return `${where} ${listWords(clauses)}. ${used}`;
}

/** A likely cause and fix for a failure, from a library of patterns. */
export interface KnownCause {
  /** Which rule matched, e.g. "prisma-foreign-key". */
  rule: string;
  cause: string;
  fix: string;
}

interface CauseRule {
  rule: string;
  /** Matched against the errors, the test's notes and the failing step. */
  pattern?: RegExp;
  status?: (status: number) => boolean;
  cause: string;
  fix: string;
}

/** Most specific first: database errors, then code errors, then answers by HTTP status. */
const RULES: readonly CauseRule[] = [
  { rule: 'prisma-foreign-key', pattern: /\bP2003\b|foreign key constraint/i, cause: 'It saves something linked to a record that doesn’t exist, such as a user or product id that isn’t in the database.', fix: 'Check that the linked record exists (or that the id comes from the signed-in user) before saving.' },
  { rule: 'unique', pattern: /\bP2002\b|unique constraint|duplicate key value|\bE11000\b|already exists/i, cause: 'Something with the same value is already saved, such as the same email twice.', fix: 'Look for the existing record first and show a friendly message, instead of letting the save fail.' },
  { rule: 'record-not-found', pattern: /\bP2025\b|record to (?:update|delete) (?:does not exist|not found)|no record was found/i, cause: 'It tried to change or delete something that isn’t in the database.', fix: 'Check the record exists first, and answer “not found” when it doesn’t.' },
  { rule: 'database-unreachable', pattern: /\bP1001\b|can'?t reach database|ECONNREFUSED[^\n]*:(?:5432|3306|27017)|connection (?:refused|terminated)[^\n]*(?:postgres|mysql|mongo)/i, cause: 'The app can’t reach its database.', fix: 'Check the database is running and the connection setting (often DATABASE_URL) is right for this environment.' },
  { rule: 'missing-setting', pattern: /environment variable|process\.env\.\w+ is (?:not set|undefined)|missing (?:an? )?(?:api key|secret|DATABASE_URL|NEXTAUTH_SECRET|\w+_KEY)|apiKey/i, cause: 'A setting the code needs (an environment variable such as a key or URL) is missing here.', fix: 'Add the missing variable to this environment’s settings (for example .env.local, or the host’s environment variables).' },
  { rule: 'validation', pattern: /ZodError|invalid_type|expected (?:number|string|boolean|object|array)[^\n]*received/i, cause: 'A field arrived in a different shape than the code’s rules expect, such as text where a number belongs.', fix: 'Convert the field before checking it (for example z.coerce.number()), or send it in the expected format.' },
  { rule: 'undefined-value', pattern: /cannot read propert(?:y|ies) of (?:undefined|null)|undefined is not an object|null is not an object|is not a function/i, cause: 'The code used a value that wasn’t there yet, such as data that hadn’t loaded or a field that was left out.', fix: 'Check the value exists before using it (for example with ?. or an early return), and show a message when it’s missing.' },
  { rule: 'not-json', pattern: /unexpected token[^\n]*json|unexpected end of json|is not valid json/i, cause: 'The page expected data from the server but got something else, often an error page.', fix: 'Check the server’s answer for this request; make the endpoint always answer with JSON, errors included.' },
  { rule: 'hydration', pattern: /hydration|did not match[^\n]*server|text content does not match/i, cause: 'The page drew something different on the server than in the browser, such as a date or a random value.', fix: 'Move values that differ (dates, random numbers, window) into a useEffect, so the server and browser draw the same thing first.' },
  { rule: 'cors', pattern: /\bCORS\b|access-control-allow-origin/i, cause: 'The browser blocked the request because the server doesn’t allow calls from this site.', fix: 'Allow this site’s address on the server, or call the API from your own server code instead.' },
  { rule: 'unreachable', pattern: /ERR_CONNECTION_REFUSED|ECONNREFUSED|fetch failed|ERR_NAME_NOT_RESOLVED|getaddrinfo/i, cause: 'The request couldn’t reach the server it was sent to.', fix: 'Check the address the code sends to, and that the server (or the outside service) is running.' },
  { rule: 'timeout', pattern: /timed? ?out|ETIMEDOUT|504/i, cause: 'The server took too long to answer.', fix: 'Find the slow step (often a database query or an outside service) and make it faster, or show progress while it runs.' },
  { rule: 'status-not-found', status: (status) => status === 404, cause: 'The address the request is sent to doesn’t exist on the server.', fix: 'Check the route’s path and file name match the address the code sends to.' },
  { rule: 'status-method', status: (status) => status === 405, cause: 'The server has this address, but not for this kind of request (for example POST).', fix: 'Export a handler for this method (such as POST) from the route file.' },
  { rule: 'status-not-allowed', status: (status) => status === 401 || status === 403, cause: 'The server decided you’re not signed in or not allowed to do this.', fix: 'If a signed-in person should be allowed, check the sign-in and role checks on the way (see the gates on the trip).' },
  { rule: 'status-too-large', status: (status) => status === 413, cause: 'What was sent is bigger than the server accepts.', fix: 'Limit the size in the form, or raise the server’s body size limit.' },
  { rule: 'status-rate-limit', status: (status) => status === 429, cause: 'The server refused because too many requests came too quickly.', fix: 'Slow down repeated requests, or raise the limit for your own app.' },
  { rule: 'status-server-error', status: (status) => status >= 500, cause: 'The server code hit an error while handling this request.', fix: 'Look at the server’s log (or the errors below) for the line it stopped at, and handle that case.' },
];

/** Causes for a test that passed on the server but should have been refused, by kind of case. */
const CASE_CAUSES: Partial<Record<NonNullable<QaCheck['caseKind']>, Omit<KnownCause, 'rule'>>> = {
  empty: { cause: 'Nothing checks the form on the server, so empty data gets through.', fix: 'Check the data on the server before saving (for example with the zod schema), and answer with a message when it’s missing.' },
  'wrong-format': { cause: 'The server doesn’t check the format of a field, so wrong values get through.', fix: 'Add a format rule on the server (for example z.string().email()) and show its message.' },
  boundary: { cause: 'Values just past the limits get through, so the limit isn’t checked on the server.', fix: 'Put the limit (min, max, length) in the server-side check too, not only in the form.' },
  'too-long': { cause: 'Very long text breaks it, so its length isn’t limited.', fix: 'Add a maximum length in the form and in the server-side check.' },
  'emoji-unicode': { cause: 'Emoji or accented letters break it, often in a database column or a text conversion.', fix: 'Store and process text as UTF-8 (utf8mb4 in MySQL) and avoid code that assumes plain English letters.' },
  'double-submit': { cause: 'Nothing stops a second press, so the action happens twice.', fix: 'Disable the button while it sends, and ignore repeats on the server (for example with a unique key).' },
  duplicate: { cause: 'Sending the same details again is accepted, so nothing checks for an existing record.', fix: 'Look for an existing record with those details first, or add a unique rule in the database.' },
  'signed-out': { cause: 'The server code doesn’t check who is signed in before doing this.', fix: 'Add a sign-in check at the start of the server code, and send people without a session to the sign-in page.' },
};

/**
 * The likely cause of one failed check, from the errors and answers the test saw. Undefined when no
 * pattern fits, so the report keeps its plain description rather than a guess.
 */
export function knownCause(check: Pick<QaCheck, 'evidence' | 'detail' | 'steps' | 'caseKind'>): KnownCause | undefined {
  const broken: QaStepResult | undefined = (check.steps ?? []).find((step) => step.status === 'failed');
  const text = [...(check.evidence ?? []), check.detail ?? '', broken?.detail ?? '', broken?.http?.error ?? ''].join('\n');
  const statuses = [broken?.http?.status, ...(check.steps ?? []).map((step) => step.http?.status), ...(check.evidence ?? []).map((line) => Number(/^(\d{3})\s/.exec(line)?.[1]))].filter((value): value is number => typeof value === 'number' && value >= 100);
  for (const rule of RULES) if (rule.pattern?.test(text)) return { rule: rule.rule, cause: rule.cause, fix: rule.fix };
  for (const rule of RULES) if (rule.status && statuses.some(rule.status)) return { rule: rule.rule, cause: rule.cause, fix: rule.fix };
  const byCase = check.caseKind ? CASE_CAUSES[check.caseKind] : undefined;
  if (!byCase || (broken && broken.kind !== 'result')) return undefined;
  const observed = broken?.detail ?? check.detail ?? '';
  const supportsCase = /^It accepted |^The app accepted the invalid value|^It worked without signing in|^The same details were accepted a second time|^Pressing twice sent [2-9]\d* requests|\bsaved twice\b/i.test(observed);
  return supportsCase ? { rule: `case-${check.caseKind}`, ...byCase } : undefined;
}

