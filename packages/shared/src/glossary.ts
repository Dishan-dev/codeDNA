/**
 * The glossary: developer words in plain English, written by us (never generated). The page marks
 * these words where they appear; pointing at one shows what it means. Order doesn't matter: longer
 * terms win over the shorter ones inside them ("server action" over "server").
 */

export interface GlossaryEntry {
  /** The word as people write it, e.g. "server action". */
  term: string;
  /** Other spellings that mean the same, e.g. "server actions". */
  also?: string[];
  /** What it means, in one or two plain sentences. */
  plain: string;
  /** Which group it belongs to on the glossary page. */
  group: 'The app' | 'Data' | 'Signing in' | 'Testing' | 'Errors';
  /** False for everyday words (page, form): listed on the glossary page, not marked in text. */
  auto?: false;
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  { term: 'browser', plain: 'The program a person uses to open the app, like Chrome or Safari. Code that runs here is on the person’s own device.', group: 'The app' },
  { term: 'server', also: ['servers'], plain: 'The computer that runs the app’s hidden part. People never see its code; the browser asks it for things and it answers.', group: 'The app' },
  { term: 'server action', also: ['server actions', 'server function', 'server functions'], plain: 'A function that runs on the server when a person presses a button or sends a form, without writing a separate API.', group: 'The app' },
  { term: 'route handler', also: ['route handlers'], plain: 'A file that answers requests at one web address (for example /api/coupons) and sends back data instead of a page.', group: 'The app' },
  { term: 'endpoint', also: ['endpoints'], plain: 'A web address the app’s code can send a request to and get an answer from, like a counter at a shop.', group: 'The app' },
  { term: 'API', also: ['APIs'], plain: 'A way for one program to ask another for something: send a request, get an answer back.', group: 'The app' },
  { auto: false, term: 'page', also: ['pages'], plain: 'One screen of the app, at its own address such as /checkout.', group: 'The app' },
  { auto: false, term: 'layout', also: ['layouts'], plain: 'The frame around a group of pages, such as a header and menu, shared by all of them.', group: 'The app' },
  { term: 'middleware', plain: 'Code that runs before a page opens, for every address it covers. Often used to check who is signed in.', group: 'The app' },
  { term: 'component', also: ['components'], plain: 'A reusable piece of the screen, like a button or a form, written once and used in many places.', group: 'The app' },
  { term: 'props', plain: 'The values a component is given by the page around it, like settings handed to it.', group: 'Data' },
  { auto: false, term: 'state', plain: 'Values the screen remembers while you use it, such as what you have typed. When it changes, the screen redraws.', group: 'Data' },
  { term: 'event handler', also: ['event handlers', 'click handler'], plain: 'The code that runs when something happens on the screen, such as a click or a key press.', group: 'The app' },
  { term: 'redirect', also: ['redirects', 'redirected'], plain: 'Sending the person to a different page automatically.', group: 'The app' },
  { auto: false, term: 'request', also: ['requests'], plain: 'A message the browser (or the server) sends to ask for something or to send data.', group: 'Data' },
  { auto: false, term: 'response', also: ['responses'], plain: 'What comes back after a request: data, a page, or an error.', group: 'Data' },
  { term: 'database', also: ['databases'], plain: 'Where the app keeps its data for good, like a big organised spreadsheet.', group: 'Data' },
  { auto: false, term: 'record', also: ['records'], plain: 'One saved item in the database, such as one order or one user.', group: 'Data' },
  { term: 'schema', also: ['schemas'], plain: 'A description of what data should look like: which fields, and what kind of value each one holds.', group: 'Data' },
  { term: 'validation', also: ['validates', 'validated'], plain: 'Checking that data is complete and in the right shape before using or saving it.', group: 'Data' },
  { term: 'JSON', plain: 'A plain-text way to write data, like { "name": "Maya" }, that programs send to each other.', group: 'Data' },
  { auto: false, term: 'form', also: ['forms'], plain: 'The boxes a person fills in and sends, such as a sign-up or checkout form.', group: 'Data' },
  { auto: false, term: 'field', also: ['fields'], plain: 'One piece of data, such as an email address, a quantity or a name.', group: 'Data' },
  { term: 'environment variable', also: ['environment variables', 'env var'], plain: 'A setting kept outside the code, like a database address or a secret key, so it can differ between your computer and the live site.', group: 'Data' },
  { term: 'session', also: ['sessions'], plain: 'How the app remembers that you are signed in, from one page to the next.', group: 'Signing in' },
  { term: 'cookie', also: ['cookies'], plain: 'A small note the browser keeps for a site and sends back with each request, often holding the session.', group: 'Signing in' },
  { term: 'token', also: ['tokens'], plain: 'A secret string that proves who you are, like a ticket the server gave you when you signed in.', group: 'Signing in' },
  { auto: false, term: 'role', also: ['roles'], plain: 'What kind of user someone is, such as admin or member, which decides what they are allowed to do.', group: 'Signing in' },
  { term: 'gate', also: ['gates'], plain: 'A check on the way through a flow that only lets some people pass, such as “signed in?” or “admin only?”.', group: 'Signing in' },
  { auto: false, term: 'flow', also: ['flows'], plain: 'One thing a person can do in the app, from what they press to what changes, such as placing an order.', group: 'Testing' },
  { term: 'unknown part', also: ['unknown parts'], plain: 'A part CodeDNA can’t follow by reading the code, because it is only decided while the app runs.', group: 'Testing' },
  { term: 'status code', also: ['status codes', 'HTTP status'], plain: 'The number a server sends back with its answer: 200 means OK, 404 means not found, 500 means the server hit an error.', group: 'Errors' },
  { term: 'hydration', plain: 'When the browser takes over a page the server already drew, so it starts responding to clicks. It breaks if the two drew different things.', group: 'Errors' },
  { term: 'CORS', plain: 'A browser safety rule: a page may only call another site’s server if that server allows it.', group: 'Errors' },
  { term: 'deploy', also: ['deployed', 'deploys'], plain: 'Putting a version of the app online so people can use it.', group: 'Testing' },
];

export interface GlossaryMatch {
  /** Where the match starts and ends in the text. */
  start: number;
  end: number;
  entry: GlossaryEntry;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byForm = new Map<string, GlossaryEntry>();
for (const entry of GLOSSARY) for (const form of [entry.term, ...(entry.also ?? [])]) byForm.set(form.toLowerCase(), entry);
/** Words written in capitals (API, JSON, CORS) only count in capitals, so "api" in a path isn't marked. */
const capitals = new Set(GLOSSARY.flatMap((entry) => [entry.term, ...(entry.also ?? [])]).filter((form) => /^[A-Z]{2,}s?$/.test(form)));
// Longest first, so "server action" is found before "server"; not inside paths, code or longer words.
const forms = [...byForm.entries()].filter(([, entry]) => entry.auto !== false).map(([form]) => form).sort((a, b) => b.length - a.length);
const pattern = new RegExp(`(?<![\\w/.\`@-])(${forms.map(escape).join('|')})(?![\\w/\`-])`, 'gi');

/**
 * The glossary words in a piece of plain text, each term marked only the first time it appears
 * (and at most `limit` in all), so a sentence isn't covered in underlines.
 */
export function glossaryMatches(text: string, limit = 3, skip: ReadonlySet<string> = new Set()): GlossaryMatch[] {
  const found: GlossaryMatch[] = [];
  const seen = new Set(skip);
  for (const match of text.matchAll(pattern)) {
    const entry = byForm.get(match[0].toLowerCase());
    if (!entry || seen.has(entry.term)) continue;
    const capital = [...capitals].find((form) => form.toLowerCase() === match[0].toLowerCase());
    if (capital && match[0] !== capital) continue;
    seen.add(entry.term);
    found.push({ start: match.index, end: match.index + match[0].length, entry });
    if (found.length >= limit) break;
  }
  return found;
}

/** One entry by its term, or by any of its other spellings. */
export const glossaryEntry = (word: string): GlossaryEntry | undefined => byForm.get(word.toLowerCase());
