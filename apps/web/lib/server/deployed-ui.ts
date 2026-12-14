import { qaDeployedTargetOf } from '@codedna/shared';
import type { Browser, Page } from 'playwright-core';

const MAX_PAGES = 3;
const MAX_REQUESTS = 90;
const ACTION_PATH = /(?:^|[\s/_-])(?:logout|logoff|signout|sign-out|signoff|delete|remove|destroy|pay|transfer|unsubscribe|revoke)(?:$|[\s/_-])/i;

export interface UiPageCheck {
  path: string;
  status: 'passed' | 'warning' | 'failed';
  detail: string;
}

export interface DeployedUiReport {
  url: string;
  pages: UiPageCheck[];
}

export function getDeployedUiConfig() {
  const endpoint = process.env.CODEDNA_UI_BROWSER_WS?.trim();
  const origins = new Set(process.env.CODEDNA_UI_TEST_ORIGINS?.split(',').flatMap((value) => {
    const target = qaDeployedTargetOf(value);
    return 'origin' in target ? [target.origin] : [];
  }));
  if (!endpoint?.startsWith('wss://') || !origins.size) return undefined;
  return { endpoint, origins };
}

function isActionPath(path: string) {
  try {
    return ACTION_PATH.test(decodeURIComponent(path));
  } catch {
    return true;
  }
}

export function deployedUiTarget(value: string, origins: ReadonlySet<string>) {
  const target = qaDeployedTargetOf(value);
  if ('problem' in target) return target;
  if (!origins.has(target.origin)) return { problem: 'This deployment is outside the site list approved for testing.' };
  if (isActionPath(new URL(target.url).pathname)) return { problem: 'Start from a page that opens the app, such as its home or sign-in page.' };
  return target;
}

/** Render and inspect a page without entering credentials or sending form data. */
async function inspectPage(page: Page, url: string, origin: string): Promise<{ check: UiPageCheck; links: string[] }> {
  const path = new URL(url).pathname;
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) return { check: { path, status: 'failed', detail: `Page returned HTTP ${response?.status() ?? 'unknown'}.` }, links: [] };
    await page.locator('body').waitFor({ state: 'visible' });
    const scan = await page.locator('body').evaluate((body) => {
      const visible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
      const buttons = [...body.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(visible);
      const forms = [...body.querySelectorAll('form')].filter(visible);
      const fields = forms.flatMap((form) => [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea')].filter(visible));
      return {
        buttons: buttons.length,
        enabledButtons: buttons.filter((button) => !button.matches(':disabled, [aria-disabled="true"]')).length,
        forms: forms.length,
        fields: fields.length,
        unlabelled: fields.filter((field) => !field.labels?.length && !field.getAttribute('aria-label') && !field.getAttribute('aria-labelledby')).length,
        links: [...body.querySelectorAll<HTMLAnchorElement>('nav a[href], [role="navigation"] a[href]')].filter(visible).slice(0, 20).map((link) => link.href),
      };
    });
    const disclosure = page.locator('details > summary:visible').first();
    let disclosureResult = '';
    let changed = true;
    if (await disclosure.count()) {
      const open = await disclosure.evaluate((item) => item.parentElement?.hasAttribute('open'));
      await disclosure.click({ timeout: 1_500 });
      changed = await disclosure.evaluate((item) => item.parentElement?.hasAttribute('open')) !== open;
      disclosureResult = changed ? ' A disclosure opened or closed as expected.' : ' A disclosure did not toggle.';
    }
    const links = scan.links.flatMap((href) => {
      const next = new URL(href);
      return next.origin === origin && !next.search && !next.hash && !isActionPath(next.pathname) ? [next.href] : [];
    });
    const issue = scan.unlabelled ? ` ${scan.unlabelled} visible form field(s) need a label.` : '';
    return {
      check: {
        path,
        status: issue || !changed ? 'warning' : 'passed',
        detail: `Loaded. ${scan.enabledButtons} of ${scan.buttons} visible buttons enabled. ${scan.fields} visible fields across ${scan.forms} forms.${issue}${disclosureResult}`,
      },
      links,
    };
  } catch {
    return { check: { path, status: 'failed', detail: 'The page did not render. Check that the URL opens directly with public access.' }, links: [] };
  }
}

export async function checkDeployedUi(browser: Browser, url: string): Promise<DeployedUiReport> {
  const origin = new URL(url).origin;
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  const deadline = setTimeout(() => void context.close().catch(() => undefined), 18_000);
  try {
    context.setDefaultTimeout(3_000);
    context.setDefaultNavigationTimeout(6_000);
    await context.routeWebSocket('**/*', (socket) => socket.close());
    let requests = 0;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const address = new URL(request.url());
      if (address.origin !== origin || !['GET', 'HEAD'].includes(request.method()) || isActionPath(address.pathname) || ++requests > MAX_REQUESTS) {
        await route.abort();
        return;
      }
      try {
        // Resolve redirects explicitly by asking the user for the final URL. No redirect is forwarded to the browser.
        const response = await route.fetch({ maxRedirects: 0, timeout: 5_000 });
        if (response.status() >= 300 && response.status() < 400) await route.abort();
        else await route.fulfill({ response });
        await response.dispose();
      } catch {
        await route.abort().catch(() => undefined);
      }
    });
    const page = await context.newPage();
    const pages: UiPageCheck[] = [];
    const pending = new Set([new URL(url).href]);
    for (const address of pending) {
      if (pages.length === MAX_PAGES) break;
      const { check, links } = await inspectPage(page, address, origin);
      pages.push(check);
      for (const link of links) pending.add(link);
    }
    return { url, pages };
  } finally {
    clearTimeout(deadline);
    await context.close().catch(() => undefined);
  }
}
