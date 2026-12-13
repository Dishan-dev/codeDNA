import type { Browser, BrowserContext, BrowserContextOptions, LaunchOptions, Locator, Page, Request, Response } from 'playwright-core';
import { QA_OWNER_LINE, QA_OWNER_PATH, ownerFileAllows, qaTargetOf, type QaTrigger } from '@codedna/shared';
import type { QaContext } from './types.js';

/** An address on this computer (localhost). */
export function isLocalUrl(value: string): boolean {
  const target = qaTargetOf(value);
  return 'kind' in target && target.kind === 'local';
}

/** Says who is visiting, on the app's own requests, so a site's owner can spot QA traffic in their logs. */
export const QA_HEADER = 'x-codedna-qa';
/** Between pages of a deployed site, so a real site is never rushed. */
export const DEPLOYED_PACE_MS = 800;
export const pause = (context: QaContext) => (context.target === 'deployed' ? new Promise((resolve) => setTimeout(resolve, DEPLOYED_PACE_MS)) : Promise.resolve());

/**
 * A fresh browser session for one check. Extra headers go to the app's own address only, never to
 * third parties. A look-only run blocks every request that would send data, so nothing is sent
 * even when a page tries to on its own — except, while `allowSend()` says so, the app's own
 * sign-in with the learner's test account.
 */
export async function openSession(browser: Browser, context: QaContext, options?: BrowserContextOptions, allowSend: () => boolean = () => false): Promise<BrowserContext> {
  const session = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options, ...(!context.interact ? { serviceWorkers: 'block' } : {}) });
  const origin = context.appUrl ? new URL(context.appUrl).origin : undefined;
  const hasPrivateHeaders = Object.keys(context.headers ?? {}).length > 0;
  await session.route('**/*', async (route) => {
    const request = route.request();
    let own = false;
    try {
      own = new URL(request.url()).origin === origin;
    } catch {
      // data: and blob: addresses are never the app's.
    }
    const writes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
    const signingIn = own && writes && allowSend();
    if (!context.interact && writes && !signingIn) return route.abort('blockedbyclient');
    if (!own) return route.continue();
    const headers = { ...request.headers(), ...context.headers, [QA_HEADER]: context.runId };
    if (!hasPrivateHeaders && !signingIn) return route.continue({ headers });
    // Keep private additions out of the browser's redirect chain.
    const response = await route.fetch({ headers, maxRedirects: 0, timeout: Math.min(30_000, context.timeoutMs) }).catch(() => undefined);
    if (!response) return route.abort('failed');
    try {
      const location = response.headers().location;
      if (signingIn && location && response.status() >= 300 && response.status() < 400) {
        const next = URL.canParse(location, request.url()) ? new URL(location, request.url()) : undefined;
        if (next?.origin !== origin) return await route.abort('blockedbyclient');
      }
      await route.fulfill({ response });
    } finally {
      await response.dispose().catch(() => undefined);
    }
  });
  return session;
}

export async function openQaPage(session: BrowserContext, clock?: Date): Promise<Page> {
  const page = await session.newPage();
  if (clock) await page.clock.setFixedTime(clock);
  return page;
}

/**
 * Whether a deployed site has agreed to full testing: it publishes /.well-known/codedna.txt with
 * the agreement line. Returns true, or the reason it hasn't, in plain words.
 */
export async function checkOwnership(origin: string, headers: Record<string, string> = {}, fetcher: typeof fetch = fetch): Promise<true | string> {
  const address = `${origin}${QA_OWNER_PATH}`;
  const howTo = `To allow it, publish ${address} containing the line “${QA_OWNER_LINE}” (in Next.js: public${QA_OWNER_PATH}). Only do this on a test or preview copy of your app.`;
  try {
    const signal = AbortSignal.timeout(10_000);
    let current = address;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await fetcher(current, { headers, redirect: 'manual', signal });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      const next = location ? new URL(location, current) : undefined;
      if (new URL(response.url || current).origin !== origin || (next && next.origin !== origin)) {
        await response.body?.cancel();
        return `${address} sends the browser to another site. ${howTo}`;
      }
      if (next) {
        await response.body?.cancel();
        current = next.href;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return `${origin} hasn’t agreed to be tested with data (${QA_OWNER_PATH} answered ${response.status}). ${howTo}`;
      }
      const text = (await response.text()).slice(0, 10_000);
      return ownerFileAllows(text) ? true : `${address} doesn’t contain “${QA_OWNER_LINE}”. ${howTo}`;
    }
    return `${address} redirects too many times. ${howTo}`;
  } catch (error) {
    return `CodeDNA couldn’t read ${address}: ${explainNetworkError(error, origin)} ${howTo}`;
  }
}

const START_APP = 'Start your app (for example “npm run dev”), check the port in the address, then try again.';

/** A failed connection in plain words, from Node's fetch error (its cause carries the system code). */
export function explainNetworkError(error: unknown, url: string): string {
  const failure = error as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = failure.cause?.code ?? '';
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();
  if (failure.name === 'TimeoutError' || failure.name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return `${url} didn’t answer in time. The app may be starting, stuck, or behind a firewall.`;
  if (code === 'ECONNREFUSED') return `Nothing is answering at ${url}. ${START_APP}`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The address ${host} couldn’t be found. Check the spelling of the address.`;
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return `${url} closed the connection without answering. Check the app is running and the address is right.`;
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(code)) return `${url}’s HTTPS certificate wasn’t accepted (${code}).`;
  return `${url} couldn’t be reached: ${failure.cause?.message ?? failure.message ?? String(error)}.`;
}

/** A browser navigation error ("net::ERR_CONNECTION_REFUSED at …") in plain words. */
export function explainNavigationError(message: string, url: string): string {
  const first = message.split('\n')[0]!;
  if (/ERR_CONNECTION_REFUSED/.test(first)) return `Nothing is answering at ${url}. ${START_APP}`;
  if (/ERR_NAME_NOT_RESOLVED/.test(first)) return `The address in ${url} couldn’t be found. Check its spelling.`;
  if (/Timeout \d+ms exceeded/i.test(first)) return `${url} didn’t finish opening within ${Number(/Timeout (\d+)ms/.exec(first)![1]) / 1000} seconds. The page may be very slow or stuck.`;
  if (/ERR_CERT|SSL/.test(first)) return `The browser didn’t accept ${url}’s HTTPS certificate.`;
  if (/ERR_TOO_MANY_REDIRECTS/.test(first)) return `${url} keeps redirecting in a loop, often a sign-in page that sends you back.`;
  if (/ERR_CONNECTION_(RESET|CLOSED)|ERR_EMPTY_RESPONSE/.test(first)) return `${url} closed the connection without sending a page. The server may have crashed.`;
  if (/Target (page, context or browser )?(has been )?closed|browser has been closed/i.test(first)) return 'The browser was closed before the page opened (the run was stopped).';
  return `It didn’t open: ${first}`;
}

/** What a page's HTTP status means for a person, and whether it's a failure or only worth a look. */
export function pageStatusOf(status: number): { status: 'failed' | 'warning'; detail: string } {
  if (status === 401) return { status: 'warning', detail: 'The page answered 401: it needs you to sign in. Journeys can sign in first with a test account.' };
  if (status === 403) return { status: 'warning', detail: 'The page answered 403: it isn’t open to visitors without the right account.' };
  if (status === 404) return { status: 'failed', detail: 'The page answered 404: it wasn’t found, though the code has it.' };
  if (status === 429) return { status: 'warning', detail: 'The page answered 429: the app asked CodeDNA to slow down.' };
  if (status >= 500) return { status: 'failed', detail: `The page answered ${status}: the server failed while making it.` };
  return { status: 'failed', detail: `The page answered ${status}.` };
}

/**
 * Whether anything answers at the app's address, before a browser starts. Any HTTP answer counts
 * (even an error page); only a failed connection doesn't. Redirects aren't followed, so this never
 * reaches past the address that was checked. Returns true, or the reason in plain words.
 */
export async function checkReachable(url: string, headers: Record<string, string> = {}, fetcher: typeof fetch = fetch, timeoutMs = 10_000): Promise<true | string> {
  try {
    const response = await fetcher(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel().catch(() => undefined);
    return true;
  } catch (error) {
    return explainNetworkError(error, url);
  }
}

/** Close the browser as soon as the run is stopped, so a case in progress ends now, not at its timeouts. */
export function closeOnAbort(browser: Browser, signal: AbortSignal | undefined): () => void {
  if (!signal) return () => undefined;
  const close = () => void browser.close().catch(() => undefined);
  if (signal.aborted) close();
  signal.addEventListener('abort', close, { once: true });
  return () => signal.removeEventListener('abort', close);
}

/** A browser already on this machine (Chrome, then Edge), or Playwright's own if it is installed. */
export async function launchBrowser(launch?: (options: LaunchOptions) => Promise<Browser>, headless = true): Promise<Browser> {
  const start = launch ?? (async (options: LaunchOptions) => (await import('playwright-core')).chromium.launch(options));
  const tried: string[] = [];
  for (const [channel, name] of [['chrome', 'Chrome'], ['msedge', 'Edge'], [undefined, 'Playwright’s Chromium']] as const) {
    try {
      return await start({ ...(channel ? { channel } : {}), headless });
    } catch (error) {
      // Keep the first line of why, so a browser that is installed but broken isn't reported as missing.
      const why = (error as Error).message
        .split('\n')
        .map((line) => line.replace(/^\s*browserType\.launch:\s*/, '').trim())
        .find((line) => line && !/^(=+|╔|║|╚)/.test(line));
      tried.push(`${name}: ${why ?? 'couldn’t start'}`);
    }
  }
  const installed = tried.filter((line) => !/not found|doesn’t exist|Executable doesn't exist|is not found|Chromium distribution .* is not found/i.test(line));
  const detail = installed.length ? ` What happened: ${installed.join('; ').slice(0, 600)}` : '';
  throw new Error(`No browser found that CodeDNA could start. Install Google Chrome or Microsoft Edge, or run “npx playwright install chromium”, then try again.${detail}`);
}

export interface SentRequest {
  method: string;
  url: string;
  status?: number;
  /** The field names the request carried (never their values). */
  fields?: string[];
  /** Used only in memory to tell whether two submissions created different records. */
  creation?: Response;
}

const MAX_FIELDS = 30;

/**
 * The field names in a request body: JSON keys, form fields (urlencoded or multipart), and the
 * fields of a Next.js server action (multipart names like `1_email`; `$ACTION…` parts skipped).
 * Only names are kept, never values.
 */
export function fieldNamesOf(body: string | null | undefined, contentType = ''): string[] {
  if (!body) return [];
  const names = new Set<string>();
  const add = (name: string) => {
    const clean = name.replace(/^\d+_/, '').trim();
    if (clean && !clean.startsWith('$ACTION') && clean.length <= 60 && names.size < MAX_FIELDS) names.add(clean);
  };
  if (/multipart\/form-data/i.test(contentType) || /^--/.test(body)) {
    for (const match of body.matchAll(/name="([^"]+)"/g)) add(match[1]!);
    return [...names];
  }
  const text = body.trim();
  if (/json/i.test(contentType) || text.startsWith('{') || text.startsWith('[')) {
    try {
      const value = JSON.parse(text) as unknown;
      // A server action sends its arguments as an array; the first object in it holds the fields.
      const object = Array.isArray(value) ? value.find((item) => item && typeof item === 'object' && !Array.isArray(item)) : value;
      if (object && typeof object === 'object') for (const key of Object.keys(object as object)) add(key);
      return [...names];
    } catch {
      return [];
    }
  }
  if (/x-www-form-urlencoded/i.test(contentType) || /^[\w%.-]+=/.test(text)) for (const key of new URLSearchParams(text).keys()) add(key);
  return [...names];
}

/** Problems a page shows while it runs, and the requests it sends. */
export function watchPage(page: Page, observeCreation = false) {
  // A missing favicon is the browser asking, not the app failing.
  const noise = (url: string) => /\/favicon\.ico(?:$|\?)/.test(url);
  const seen = { consoleErrors: [] as string[], pageErrors: [] as string[], serverErrors: [] as string[], failedRequests: [] as string[], sent: [] as SentRequest[] };
  const requests = new WeakMap<Request, SentRequest>();
  page.on('console', (message) => {
    if (message.type() === 'error' && !noise(message.location().url)) seen.consoleErrors.push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => seen.pageErrors.push(error.message.slice(0, 300)));
  page.on('response', (response) => {
    const request = response.request();
    if (response.status() >= 500 && !noise(response.url())) seen.serverErrors.push(`${response.status()} ${request.method()} ${response.url()}`.slice(0, 300));
    const sent = requests.get(request);
    if (sent) {
      sent.status = response.status();
      if (observeCreation && sent.method === 'POST' && sent.status === 201) sent.creation = response;
    }
  });
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? '';
    // Aborted by the page, or blocked on purpose by a look-only run: not the app failing.
    if (!/abort|blocked_by_client/i.test(reason) && !noise(request.url())) seen.failedRequests.push(`${request.method()} ${request.url()} — ${reason}`.slice(0, 300));
  });
  page.on('request', (request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return;
    const fields = fieldNamesOf(request.postData(), request.headers()['content-type'] ?? '');
    const sent = { method: request.method(), url: request.url(), ...(fields.length ? { fields } : {}) };
    requests.set(request, sent);
    seen.sent.push(sent);
  });
  return seen;
}
export type PageWatch = ReturnType<typeof watchPage>;
export const mark = (seen: PageWatch) => ({ console: seen.consoleErrors.length, page: seen.pageErrors.length, server: seen.serverErrors.length, failed: seen.failedRequests.length, sent: seen.sent.length });
export type WatchMark = ReturnType<typeof mark>;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Match a traced label even when it was shortened with "…". */
export const nameMatcher = (label: string) => (label.endsWith('…') ? new RegExp(`^\\s*${escape(label.slice(0, -1).trim())}`, 'i') : new RegExp(`^\\s*${escape(label)}\\s*$`, 'i'));

/**
 * Find what the person uses, the way they would: by its name, then its label, placeholder,
 * tooltip or visible text. The traced label can be any of these.
 */
export async function findTrigger(page: Page, trigger: QaTrigger): Promise<Locator | undefined> {
  const name = nameMatcher(trigger.label);
  const candidates = [page.getByRole(trigger.role, { name }), page.getByLabel(name), page.getByPlaceholder(name), page.getByTitle(name), page.getByText(name, { exact: false })].map((locator) => locator.first());
  // The first try waits for the page to settle; the rest only look.
  for (const [index, locator] of candidates.entries()) if (await locator.isVisible({ timeout: index === 0 ? 2_500 : 300 }).catch(() => false)) return locator;
  return undefined;
}
