/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Parts of this file run inside the page (page.evaluate), so they use the browser's types.
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { worstStatus, type QaCheck, type QaStatus, type QaStepResult, type QaSuite } from '@codedna/shared';
import { explainNavigationError, launchBrowser, mark, openSession, pause, watchPage } from './browser.js';
import { pathOf } from './flows-runner.js';
import type { QaContext, QaRunner } from './types.js';
import { walkTargets } from './walk-runner.js';

/** One thing on the page the explorer may use. Names only, never the app's code. */
export interface ExploreElement {
  id: number;
  tag: string;
  role: string;
  type?: string;
  name: string;
  /** Same-site links only carry their path. */
  href?: string;
}

/** What the explorer sees after each step: the page's own visible text and controls. */
export interface ExploreSnapshot {
  path: string;
  title: string;
  /** Visible text, shortened. */
  text: string;
  elements: ExploreElement[];
  /** Problems the page showed after the last step. */
  problems: string[];
}

export interface ExploreDecision {
  action: 'click' | 'fill' | 'done';
  element: number;
  value: string;
  /** Why, in a sentence: shown in the report next to the step. */
  reason: string;
}

/** Picks the next step. The CLI's version asks Claude; tests stand in for it. */
export interface ExploreDecider {
  decide: (snapshot: ExploreSnapshot, history: string[]) => Promise<ExploreDecision | { problem: string }>;
}

/** Never pressed by the explorer, whatever it decides: these can't be undone or end the session. */
const DESTRUCTIVE = /\b(?:delete|remove|erase|destroy|pay|purchase|buy|checkout|transfer|withdraw|log ?out|sign ?out|deactivate|suspend|cancel (?:account|subscription)|unsubscribe|reset)\b/i;
const MAX_PAGES = 10;
const MAX_STEPS = 8;
const ATTRIBUTE = 'data-codedna-explore';

/** The page as the explorer sees it: visible controls get a number it can point at. */
export async function snapshotOf(page: Page, problems: string[]): Promise<ExploreSnapshot> {
  const seen = await page
    .evaluate((attribute) => {
      const visible = (element: Element) => {
        const box = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const selector = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=checkbox], [role=tab]';
      const elements = [...document.querySelectorAll(selector)].filter(visible).slice(0, 80);
      return {
        title: document.title.slice(0, 120),
        text: (document.body?.innerText ?? '').replace(/\n{2,}/g, '\n').slice(0, 2_500),
        elements: elements.map((element, id) => {
          element.setAttribute(attribute, String(id));
          const input = element as HTMLInputElement;
          const label = (input.labels?.[0]?.innerText ?? element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? (element as HTMLElement).innerText ?? input.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
          const link = element instanceof HTMLAnchorElement ? element.href : undefined;
          return {
            id,
            tag: element.tagName.toLowerCase(),
            role: element.getAttribute('role') ?? (element instanceof HTMLAnchorElement ? 'link' : element instanceof HTMLButtonElement ? 'button' : element.tagName.toLowerCase()),
            ...(element instanceof HTMLInputElement ? { type: element.type } : {}),
            name: label,
            ...(link ? { href: link } : {}),
          };
        }),
      };
    }, ATTRIBUTE)
    .catch(() => ({ title: '', text: '', elements: [] as (ExploreElement & { href?: string })[] }));
  const origin = new URL(page.url()).origin;
  // Links to other sites are left out: the explorer stays on the app.
  const elements = seen.elements.flatMap((element) => {
    if (!element.href) return [element];
    try {
      const url = new URL(element.href);
      return url.origin === origin ? [{ ...element, href: url.pathname }] : [];
    } catch {
      return [];
    }
  });
  return { path: pathOf(page.url()), title: seen.title, text: seen.text, elements, problems: problems.slice(0, 6) };
}

/** Whether a decision is safe to carry out on this snapshot; a reason when it isn't. */
export function vetDecision(decision: ExploreDecision, snapshot: ExploreSnapshot): ExploreElement | string {
  const element = snapshot.elements.find((item) => item.id === decision.element);
  if (!element) return 'It pointed at something that isn’t on the page.';
  if (DESTRUCTIVE.test(element.name)) return `“${element.name}” could change data in a way that can’t be undone, so it’s never pressed.`;
  if (decision.action === 'fill' && !['input', 'textarea', 'select'].includes(element.tag)) return 'It tried to type into something that isn’t a field.';
  if (decision.action === 'fill' && decision.value.length > 6_000) return 'The value was too long to type.';
  return element;
}

async function explorePage(page: Page, context: QaContext, decider: ExploreDecider, path: string): Promise<{ steps: QaStepResult[]; detail: string }> {
  const seen = watchPage(page);
  const steps: QaStepResult[] = [];
  const problemsSince = (before: ReturnType<typeof mark>) => [...seen.pageErrors.slice(before.page), ...seen.serverErrors.slice(before.server), ...seen.failedRequests.slice(before.failed), ...seen.consoleErrors.slice(before.console)];
  const statusSince = (before: ReturnType<typeof mark>): QaStatus => (seen.pageErrors.length > before.page || seen.serverErrors.length > before.server ? 'failed' : seen.consoleErrors.length > before.console || seen.failedRequests.length > before.failed ? 'warning' : 'passed');
  let before = mark(seen);
  const response = await page.goto(new URL(path, context.appUrl).toString(), { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch((error: Error) => error);
  if (response instanceof Error) {
    steps.push({ kind: 'open', label: `Open ${path}`, status: 'failed', detail: explainNavigationError(response.message, new URL(path, context.appUrl).toString()) });
    return { steps, detail: 'The page didn’t open.' };
  }
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  steps.push({ kind: 'open', label: `Open ${path}`, status: statusSince(before), ...(problemsSince(before)[0] ? { detail: problemsSince(before)[0] } : {}) });
  const origin = new URL(context.appUrl!).origin;
  const history: string[] = [];
  let ended = 'It ran out of steps to try.';
  for (let turn = 0; turn < MAX_STEPS; turn++) {
    if (context.signal?.aborted) {
      ended = 'The run was stopped.';
      break;
    }
    if (new URL(page.url()).origin !== origin) {
      ended = 'It left the app, so exploring stopped.';
      break;
    }
    const snapshot = await snapshotOf(page, problemsSince(before));
    const decision = await decider.decide(snapshot, history);
    if ('problem' in decision) {
      steps.push({ kind: 'result', label: 'AI picks the next step', status: 'skipped', detail: decision.problem, decidedBy: 'ai' });
      ended = decision.problem;
      break;
    }
    if (decision.action === 'done') {
      ended = decision.reason || 'The AI had nothing more to try here.';
      break;
    }
    const element = vetDecision(decision, snapshot);
    if (typeof element === 'string') {
      history.push(`Not allowed: ${element}`);
      steps.push({ kind: 'result', label: 'AI picks the next step', status: 'skipped', detail: element, decidedBy: 'ai' });
      continue;
    }
    before = mark(seen);
    const target = page.locator(`[${ATTRIBUTE}="${element.id}"]`).first();
    const name = element.name || element.tag;
    const label = decision.action === 'fill' ? `Type “${decision.value.length > 40 ? `${decision.value.slice(0, 40)}…` : decision.value}” into “${name}”` : `Click “${name}”`;
    try {
      if (decision.action === 'fill') {
        if (element.tag === 'select') await target.selectOption({ label: decision.value }, { timeout: 3_000 }).catch(() => target.selectOption(decision.value, { timeout: 3_000 }));
        else await target.fill(decision.value, { timeout: 3_000 });
      } else await target.click({ timeout: 3_000 });
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
      await page.waitForTimeout(300);
    } catch (error) {
      steps.push({ kind: decision.action === 'fill' ? 'fill' : 'press', label, status: 'warning', detail: `${decision.reason} It couldn’t be done: ${(error as Error).message.split('\n')[0]}`, decidedBy: 'ai' });
      history.push(`${label}: couldn’t be done.`);
      continue;
    }
    const status = statusSince(before);
    const problems = problemsSince(before);
    const moved = pathOf(page.url());
    steps.push({ kind: decision.action === 'fill' ? 'fill' : 'press', label, status, detail: `${decision.reason}${problems[0] ? ` — ${problems[0]}` : moved !== snapshot.path ? ` — now on ${moved}.` : ''}`, decidedBy: 'ai' });
    history.push(`${label} → ${status}${problems[0] ? `: ${problems[0]}` : ''}${moved !== snapshot.path ? ` (now on ${moved})` : ''}`);
  }
  const bad = steps.filter((step) => step.status === 'failed');
  return { steps, detail: bad.length ? `The AI found ${bad.length} step${bad.length === 1 ? '' : 's'} that broke something.` : ended };
}

const slug = (text: string) => text.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'home';

/**
 * The optional AI explorer: on each page, Claude sees the visible text and controls (never the
 * code) and picks the next click or value to try, hunting for bugs the fixed cases miss. Runs only
 * with --ai, a key, and --for-real; the fixed plan works without it.
 */
export const exploreRunner: QaRunner = {
  id: 'explore',
  title: 'AI explorer',
  unavailable: async (context) => {
    if (!context.ai) return 'Add --ai to let an AI pick extra steps to try (needs ANTHROPIC_API_KEY). The other checks work without it.';
    if (!context.appUrl) return 'Give your running app’s address with --url, for example --url http://localhost:3000.';
    if (!context.interact) return 'It clicks and types, so it needs --for-real (use a test copy of your app).';
    if (!walkTargets(context.bundle.features).length) return 'CodeDNA found no pages it can open by itself.';
    return undefined;
  },
  plan: async (context) => {
    const pages = walkTargets(context.bundle.features).slice(0, MAX_PAGES);
    return [
      {
        text: `Let AI (Claude, with your Anthropic key) explore ${pages.length} page${pages.length === 1 ? '' : 's'} of ${context.appUrl}: up to ${MAX_STEPS} clicks or values per page, picked one at a time to find bugs. After each step it is sent that page’s visible text, the names of its buttons, links and fields, and any errors — never your code. Deleting, paying and signing out are never pressed.`,
        runsProjectCode: true,
      },
    ];
  },
  run: async (context): Promise<QaSuite> => {
    const startedAt = new Date();
    const folder = join(context.root, '.codedna', 'qa', context.runId);
    await mkdir(folder, { recursive: true });
    const browser = await launchBrowser();
    const checks: QaCheck[] = [];
    const deadline = Date.now() + context.timeoutMs;
    try {
      for (const path of walkTargets(context.bundle.features).slice(0, MAX_PAGES)) {
        const id = `explore:${path}`;
        const title = `AI explored ${path}`;
        if (context.signal?.aborted || Date.now() > deadline) {
          checks.push({ id, title, status: 'skipped', caseKind: 'explore', page: path, detail: context.signal?.aborted ? 'Skipped: the run was stopped.' : 'Skipped: ran out of time.' });
          continue;
        }
        context.log(`  Exploring ${path} with AI…`);
        const session = await openSession(browser, context);
        const page = await session.newPage();
        const started = Date.now();
        const file = `explore-${slug(path)}.jpg`;
        try {
          const outcome = await explorePage(page, context, context.ai!, path);
          await page.screenshot({ path: join(folder, file), type: 'jpeg', quality: 60 }).catch(() => undefined);
          const ran = outcome.steps.map((step) => step.status).filter((status) => status !== 'skipped');
          const check: QaCheck = {
            id,
            title,
            status: ran.length ? worstStatus(ran) : 'skipped',
            caseKind: 'explore',
            page: path,
            detail: outcome.detail,
            steps: outcome.steps,
            ...((await access(join(folder, file)).then(() => true, () => false)) ? { screenshot: `${context.runId}/${file}` } : {}),
            durationMs: Date.now() - started,
          };
          checks.push(check);
          context.onCheck?.(check);
        } finally {
          await session.close().catch(() => undefined);
        }
        await pause(context);
      }
    } finally {
      await browser.close().catch(() => undefined);
    }
    return { runner: 'explore', title: 'AI explorer', status: worstStatus(checks.map((check) => check.status)), note: context.appUrl ?? '', checks, startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime() };
  },
};
