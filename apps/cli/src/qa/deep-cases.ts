/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { BrowserContextOptions, Locator, Page, Request } from 'playwright-core';
import type { QaCaseKind } from '@codedna/shared';

export const isMobileCase = (kind: QaCaseKind) => kind === 'mobile-reach' || kind === 'mobile-happy-path';

export async function phoneOptions(): Promise<BrowserContextOptions> {
  const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = (await import('playwright-core')).devices['iPhone 13']!;
  return { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent };
}

/** Check actual layout and use a trial click so a reachability check never activates the control. */
export async function mobileProblem(page: Page, control: Locator | undefined): Promise<string | undefined> {
  const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
  if (overflow > 2) return 'The page scrolls ' + overflow + ' pixels sideways on an iPhone 13.';
  if (!control) return 'The expected control is hidden on the phone.';
  const error = await control.click({ trial: true, timeout: 1500 }).then(() => undefined, (failure: Error) => failure.message);
  if (!error) return undefined;
  if (/intercept.*pointer|another element/i.test(error)) return 'Another element covers the control at the tap point.';
  return 'The control could not be tapped on the phone.';
}

type Fault = 'server-error' | 'server-timeout' | 'offline';
export const isFault = (kind: QaCaseKind): kind is Fault => kind === 'server-error' || kind === 'server-timeout' || kind === 'offline';

/** Intercept only the expected same-origin request and preserve the ordinary context routes. */
export async function installFault(
  page: Page,
  kind: Fault,
  origin: string,
  method: string,
  pathMatches: (path: string) => boolean,
): Promise<() => boolean> {
  const named = (url: URL) => url.origin === origin && pathMatches(url.pathname);
  let applied = false;
  if (kind === 'offline') {
    page.on('request', (request: Request) => {
      if (request.method() === method && named(new URL(request.url()))) applied = true;
    });
    await page.context().setOffline(true);
  } else {
    await page.route(named, async (route) => {
      if (route.request().method() !== method) return route.fallback();
      applied = true;
      if (kind === 'server-timeout') await route.abort('timedout');
      else await route.fulfill({ status: 500, json: { error: 'Simulated service error' } });
    });
  }
  return () => applied;
}

/** Look for fresh visible error text and wait at most ten seconds for loading to finish. */
export async function waitForRecovery(page: Page, before: string[], applied: () => boolean, crashed: () => boolean, timeoutMs = 10_000): Promise<{ error: boolean; busy: boolean }> {
  const deadline = Date.now() + timeoutMs;
  let state = { error: false, busy: false };
  do {
    if (page.isClosed() || crashed()) break;
    state = await page.evaluate((before) => {
      if (document.contentType === 'application/json') return { error: false, busy: false };
      const earlier = new Set(before);
      const visible = (node: HTMLElement) => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible' && !node.closest('[aria-hidden=true]');
      const text = document.body?.innerText.split('\n').map((line) => line.trim()).filter(Boolean) ?? [];
      const fresh = text.filter((line) => !earlier.has(line));
      const error = fresh.some((line) => !/^no errors?\b/i.test(line) && /\b(?:error|failed|unable|offline|unavailable|could not|couldn’t|couldn't|try again|went wrong|timed out|connection (?:lost|failed))\b/i.test(line));
      const busy = [...document.querySelectorAll<HTMLElement>('[aria-busy=true], [role=progressbar], progress, [data-loading=true], [aria-label*=loading i], .spinner, .loading-spinner')].some(visible)
        || fresh.some((line) => /^(?:loading|saving|submitting|sending|processing)(?:[.…]+|$)/i.test(line));
      return { error, busy };
    }, before).catch(() => state);
    if (applied() && state.error && !state.busy) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(200, deadline - Date.now()))));
  } while (Date.now() < deadline);
  return state;
}

/** Keep direct reads on concrete, ordinary page paths. Never invent values for dynamic routes. */
export function directPage(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') &&
    !['?', '#', '\\', '*', '[', ']', '(', ')', '%'].some((char) => path.includes(char)) &&
    !path.split('/').some((segment) => /^(?:\.{1,2}|api|log-?out|sign-?out|delete|remove|pay)$/i.test(segment));
}

export async function blockWrites(page: Page): Promise<() => boolean> {
  let attempted = false;
  await page.route('**/*', (route) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())) return route.fallback();
    attempted = true;
    return route.abort('blockedbyclient');
  });
  return () => attempted;
}
