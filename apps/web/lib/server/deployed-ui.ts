import { qaDeployedTargetOf } from '@codedna/shared';
import type { Browser, Locator, Page } from 'playwright-core';

const MAX_PAGES = 3;
const MAX_REQUESTS = 90;
const ACTION_PATH = /(?:^|[\s/_.-])(?:log[\s_-]?(?:out|off)|sign[\s_-]?(?:out|off)|delete|remove|destroy|pay|transfer|unsubscribe|revoke)(?:$|[\s/_.-])/i;

interface UiInteraction {
  label: string;
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
}

export interface UiPageCheck {
  path: string;
  status: 'passed' | 'warning' | 'failed';
  detail: string;
  interactions?: UiInteraction[];
}

export interface DeployedUiReport {
  url: string;
  pages: UiPageCheck[];
}

export type ReadUiResource = (url: URL, method: string, headers?: Record<string, string>) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>;

export function getDeployedUiConfig() {
  const endpoint = process.env.CODEDNA_UI_BROWSER_WS?.trim();
  const origins = new Set(process.env.CODEDNA_UI_TEST_ORIGINS?.split(',').flatMap((value) => {
    const target = qaDeployedTargetOf(value);
    return 'origin' in target ? [target.origin] : [];
  }));
  const redisUrl = process.env.CODEDNA_UI_REDIS_URL?.trim();
  const redisToken = process.env.CODEDNA_UI_REDIS_TOKEN?.trim();
  const redis = redisUrl?.startsWith('https://') && redisToken ? { url: redisUrl, token: redisToken } : undefined;
  if (!endpoint?.startsWith('wss://') || (!origins.size && !redis)) return undefined;
  return { endpoint, origins, redis };
}

function isActionPath(path: string) {
  try {
    return ACTION_PATH.test(decodeURIComponent(path));
  } catch {
    return true;
  }
}

export function deployedUiTarget(value: string, origins?: ReadonlySet<string>) {
  const target = qaDeployedTargetOf(value);
  if ('problem' in target) return target;
  if (origins && !origins.has(target.origin)) return { problem: 'This deployment is outside the site list approved for testing.' };
  if (isActionPath(new URL(target.url).pathname)) return { problem: 'Start from a page that opens the app, such as its home or sign-in page.' };
  return target;
}

function safeNavigation(href: string, base: string, origin: string) {
  try {
    const target = new URL(href, base);
    if (target.origin === origin && !target.username && !target.password && !target.search && !target.hash && !isActionPath(target.pathname)) return target.href;
  } catch {
    return undefined;
  }
  return undefined;
}

async function firstEligible(candidates: Locator, eligible: (candidate: Locator) => Promise<boolean>) {
  const count = Math.min(await candidates.count(), 12);
  for (let index = 0; index < count; index++) {
    const candidate = candidates.nth(index);
    if (await eligible(candidate)) return candidate;
  }
  return undefined;
}

async function checkDisclosure(page: Page): Promise<UiInteraction> {
  const label = 'Disclosure button';
  try {
    const candidates = page.locator('details > summary:visible, button[type="button"][aria-expanded][aria-controls]:visible');
    const button = await firstEligible(candidates, (item) => item.evaluate((element) => {
      return !element.closest('form, [aria-disabled="true"], [inert]') && !element.matches(':disabled, [form], [formaction]');
    }));
    if (!button || isActionPath(await button.innerText()) || isActionPath(await button.getAttribute('aria-label') ?? '')) {
      return { label, status: 'skipped', detail: 'No supported disclosure button.' };
    }
    const expanded = (element: Element) => element.tagName === 'SUMMARY' ? element.parentElement?.hasAttribute('open') : element.getAttribute('aria-expanded') === 'true';
    const before = await button.evaluate(expanded);
    await button.click({ timeout: 1_500 });
    const changed = (await button.evaluate(expanded)) !== before;
    return { label, status: changed ? 'passed' : 'failed', detail: changed ? 'Expanded or collapsed as expected.' : 'The button did not change its expanded state.' };
  } catch {
    return { label, status: 'failed', detail: 'Could not activate the disclosure button.' };
  }
}

async function checkFormInput(page: Page): Promise<UiInteraction> {
  const label = 'Form input';
  try {
    const fields = page.locator('form input:is(:not([type]), [type="text"], [type="email"], [type="url"]):not([readonly], :disabled):visible');
    const field = await firstEligible(fields, async (item) => (await item.inputValue()) === '');
    if (!field) return { label, status: 'skipped', detail: 'No empty text, email or URL field.' };
    const type = await field.evaluate((element) => (element as HTMLInputElement).type);
    const sample = type === 'email' ? 'tester@example.invalid' : type === 'url' ? 'https://example.invalid' : 'CodeDNA test';
    try {
      await field.fill(sample, { timeout: 1_500 });
      const accepted = await field.evaluate((element) => {
        const input = element as HTMLInputElement;
        return !!input.value && !input.validity.valueMissing;
      });
      return { label, status: accepted ? 'passed' : 'failed', detail: accepted ? 'Accepted and retained sample input.' : 'The field stayed empty after typing.' };
    } finally {
      await field.clear({ timeout: 1_500 }).catch(() => undefined);
    }
  } catch {
    return { label, status: 'failed', detail: 'Could not type into the field.' };
  }
}

async function openPage(page: Page, start: string, redirects: Map<string, string | null>) {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    redirects.delete(url);
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => null);
    const next = redirects.get(url);
    if (next === null) return { problem: 'The page redirects outside the approved navigation scope.' };
    if (next) {
      url = next;
      continue;
    }
    return response ? { response } : { problem: 'The page could not be opened.' };
  }
  return { problem: 'The page redirected too many times.' };
}

/** Exercise a disclosure and an empty field without submitting form data. */
async function inspectPage(page: Page, url: string, origin: string, redirects: Map<string, string | null>): Promise<{ check: UiPageCheck; links: string[] }> {
  let path = new URL(url).pathname;
  try {
    const opened = await openPage(page, url, redirects);
    if (!opened.response) return { check: { path, status: 'failed', detail: opened.problem }, links: [] };
    path = new URL(opened.response.url()).pathname;
    if (!opened.response.ok()) return { check: { path, status: 'failed', detail: `Page returned HTTP ${opened.response.status()}.` }, links: [] };
    await page.locator('body').waitFor({ state: 'visible' });
    await page.waitForLoadState('load', { timeout: 2_000 }).catch(() => undefined);
    const interactions = [await checkDisclosure(page), await checkFormInput(page)];
    const candidates = await page.locator('a[href]:not([download]):visible').evaluateAll((anchors) => anchors.slice(0, 30).map((anchor) => ({ href: (anchor as HTMLAnchorElement).href, label: anchor.getAttribute('aria-label') ?? anchor.textContent ?? '' })));
    const links = candidates.flatMap(({ href, label }) => {
      const target = safeNavigation(href, url, origin);
      return target && !isActionPath(label) ? [target] : [];
    });
    const status = interactions.some((item) => item.status === 'failed') ? 'failed' : interactions.every((item) => item.status === 'skipped') ? 'warning' : 'passed';
    return { check: { path, status, detail: 'Page loaded.', interactions }, links };
  } catch {
    return { check: { path, status: 'failed', detail: 'The page did not render. Check that the URL opens directly with public access.' }, links: [] };
  }
}

export async function checkDeployedUi(browser: Browser, url: string, read?: ReadUiResource): Promise<DeployedUiReport> {
  const origin = new URL(url).origin;
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  const deadline = setTimeout(() => void context.close().catch(() => undefined), 18_000);
  try {
    context.setDefaultTimeout(3_000);
    context.setDefaultNavigationTimeout(6_000);
    await context.routeWebSocket('**/*', (socket) => socket.close());
    const page = await context.newPage();
    const redirects = new Map<string, string | null>();
    let requests = 0;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const address = new URL(request.url());
      if (address.origin !== origin || !['GET', 'HEAD'].includes(request.method()) || isActionPath(address.pathname) || ++requests > MAX_REQUESTS) {
        await route.abort();
        return;
      }
      try {
        const response = read
          ? await read(address, request.method(), await request.allHeaders())
          : await route.fetch({ maxRedirects: 0, timeout: 5_000 });
        const remote = 'dispose' in response;
        try {
          const status = remote ? response.status() : response.status;
          const location = (remote ? response.headers() : response.headers).location;
          if (status >= 300 && status < 400 && location) {
            if (request.isNavigationRequest() && request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
              redirects.set(address.href, safeNavigation(location, address.href, origin) ?? null);
              // Complete this navigation locally so Chromium cannot race the next step with an error page.
              await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Redirect</title>' });
            } else {
              await route.abort();
            }
          } else {
            await route.fulfill(remote ? { response } : response);
          }
        } finally {
          if (remote) await response.dispose();
        }
      } catch {
        await route.abort().catch(() => undefined);
      }
    });
    const pages: UiPageCheck[] = [];
    const pending = new Set([new URL(url).href]);
    const visitedPaths = new Set<string>();
    for (const address of pending) {
      if (pages.length === MAX_PAGES) break;
      if (visitedPaths.has(new URL(address).pathname)) continue;
      const { check, links } = await inspectPage(page, address, origin, redirects);
      if (!visitedPaths.has(check.path)) pages.push(check);
      visitedPaths.add(check.path);
      for (const link of links) pending.add(link);
    }
    return { url, pages };
  } finally {
    clearTimeout(deadline);
    await context.close().catch(() => undefined);
  }
}
