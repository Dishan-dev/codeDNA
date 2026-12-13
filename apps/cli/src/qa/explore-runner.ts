/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { join } from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { worstStatus, type QaCheck, type QaStatus, type QaStepResult } from '@codedna/shared';
import { closeOnAbort, launchBrowser, mark, pause, watchPage } from './browser.js';
import { browserCheck } from './case-runner.js';
import { DEFAULT_EXPLORE_LIMITS, qaInputSeed, type ExploreLimits } from './config.js';
import { valueFor, type FormField } from './flows-runner.js';
import type { QaContext, QaRunner } from './types.js';
import { walkTargets } from './walk-runner.js';

export interface ExploreElement {
  id: number;
  tag: string;
  role: string;
  type?: string;
  name: string;
  href?: string;
}

/** Only the page path, eligible controls and categories of browser errors go to the model. */
export interface ExploreSnapshot {
  path: string;
  elements: ExploreElement[];
  problems: string[];
}

export interface ExploreDecision {
  action: 'click' | 'fill' | 'done';
  element: number;
  reason: string;
}

export interface ExploreUsage {
  input: number;
  output: number;
}

export interface ExploreDecider {
  decide: (snapshot: ExploreSnapshot, history: readonly string[], signal?: AbortSignal) => Promise<(ExploreDecision | { problem: string }) & { usage?: ExploreUsage }>;
}

/** Includes the original destructive guard, plus controls for sensitive account actions. */
const DESTRUCTIVE = /\b(?:delete|remove|erase|destroy|pay(?:ment)?|purchase|buy|checkout|place[\s_-]+order|transfer|withdraw|log[\s_-]*(?:in|out)|sign[\s_-]*(?:in|out|up)|deactivate|suspend|cancel[\s_-]+(?:account|subscription)|unsubscribe|reset|approve|reject)\b/i;
const SENSITIVE = /\b(?:admin(?:istration|istrator)?|impersonat\w*|permissions?|roles?|passwords?|credentials?|tokens?|secrets?|api[\s_-]+keys?|credit[\s_-]+card|billing|upload|download)\b/i;
const FORM_FIELDS = ['text', 'email', 'number', 'tel', 'url', 'search', 'date', 'textarea', 'select'];
const ATTRIBUTE = 'data-codedna-explore';
const HISTORY_SIZE = 16;

function blocked(value: string): boolean {
  const words = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return DESTRUCTIVE.test(words) || SENSITIVE.test(words);
}

function insideApp(value: string, origin: string): URL | undefined {
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password || blocked(decodeURIComponent(url.pathname))) return undefined;
    if ([...url.searchParams].some(([key, value]) => blocked(key) || blocked(value))) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

function appPath(value: string, origin: string): string | undefined {
  const url = insideApp(value, origin);
  if (!url || /^\/api(?:\/|$)/i.test(decodeURIComponent(url.pathname))) return undefined;
  return url.pathname.replace(/\/+$/, '') || '/';
}

function startPages(context: QaContext): string[] {
  if (!context.appUrl) return [];
  const origin = new URL(context.appUrl).origin;
  const pages = [...new Set(walkTargets(context.bundle.features).flatMap((path) => appPath(path, origin) ?? []))];
  return pages.includes('/') ? ['/', ...pages.filter((path) => path !== '/')] : pages;
}

const canFill = (element: ExploreElement) => FORM_FIELDS.includes(element.type ?? element.tag);
const canClick = (element: ExploreElement) => element.tag === 'a' || element.tag === 'button'
  || ['button', 'checkbox', 'tab'].includes(element.role)
  || (element.tag === 'input' && ['button', 'submit', 'checkbox', 'radio'].includes(element.type ?? ''));

export function vetDecision(decision: ExploreDecision, snapshot: ExploreSnapshot): ExploreElement | string {
  const element = snapshot.elements.find((item) => item.id === decision.element);
  if (!element) return 'The selected control is unavailable.';
  if (blocked(element.name) || element.href && blocked(element.href)) return 'This action is outside ordinary flow testing.';
  if (decision.action === 'fill' && !canFill(element)) return 'The selected control is not an editable field.';
  if (decision.action === 'click' && !canClick(element)) return 'The selected control cannot be clicked.';
  return element;
}

/** IDs are scoped to one snapshot and cannot resolve to controls on the next page. */
async function snapshotOf(page: Page, path: string, problems: string[], turn: number, origin: string): Promise<ExploreSnapshot> {
  const candidates = await page.evaluate(({ attribute, turn }) => {
    const selector = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=checkbox], [role=tab]';
    return [...document.querySelectorAll<HTMLElement>(selector)].flatMap((element, index) => {
      const style = getComputedStyle(element);
      if (!element.getClientRects().length || style.visibility !== 'visible' || element.closest('[aria-hidden=true], [inert], [aria-disabled=true]') || element.matches(':disabled,[readonly]')) return [];
      const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? element : undefined;
      const link = element instanceof HTMLAnchorElement ? element : undefined;
      const submit = element instanceof HTMLButtonElement || element instanceof HTMLInputElement ? element : undefined;
      const form = field?.form ?? submit?.form ?? element.closest('form');
      if (form?.querySelector('input[type=password], input[type=file], [autocomplete^=cc-], [autocomplete=one-time-code]')) return [];
      if (link?.hasAttribute('download')) return [];
      const target = link?.target || (submit?.hasAttribute('formtarget') ? submit.formTarget : form?.target);
      if (target && target !== '_self') return [];
      const name = (field?.labels?.[0]?.innerText || element.getAttribute('aria-label') || field?.getAttribute('placeholder') || element.innerText || field?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (!name) return [];
      const tag = element.tagName.toLowerCase();
      element.setAttribute(attribute, turn + '-' + index);
      return [{
        id: index,
        tag,
        role: element.getAttribute('role') ?? (link ? 'link' : tag),
        name,
        ...(element instanceof HTMLInputElement ? { type: element.type } : {}),
        ...(link ? { link: link.href } : {}),
        action: (submit?.hasAttribute('formaction') ? submit.formAction : form?.action) ?? '',
        formName: form?.getAttribute('aria-label') ?? '',
        fieldName: field?.name ?? '',
      }];
    }).slice(0, 120);
  }, { attribute: ATTRIBUTE, turn });
  const elements: ExploreElement[] = [];
  for (const { link, action, formName, fieldName, ...element } of candidates) {
    if (blocked(element.name) || blocked(formName) || blocked(fieldName) || element.type === 'reset') continue;
    if (action && !insideApp(action, origin)) continue;
    const href = link ? appPath(link, origin) : undefined;
    if (link && !href || !canFill(element) && !canClick(element)) continue;
    elements.push({ ...element, ...(href ? { href } : {}) });
    if (elements.length === 60) break;
  }
  return { path, elements, problems };
}

async function fillSample(locator: Locator, element: ExploreElement, serial: number): Promise<void> {
  if (element.tag === 'select') {
    const options = await locator.locator('option:enabled').evaluateAll((nodes) => nodes.map((node) => {
      const option = node as HTMLOptionElement;
      return { value: option.value, label: option.label };
    }));
    const option = options.find(({ value, label }) => value && !blocked(value) && !blocked(label));
    if (!option) throw new Error('There is no ordinary option to select.');
    await locator.selectOption(option.value, { timeout: 3_000 });
    return;
  }
  const field: FormField = {
    index: 0, label: element.name, name: element.name, required: false,
    tag: element.tag === 'textarea' ? 'textarea' : 'input', type: element.type ?? element.tag,
  };
  await locator.fill(valueFor(field, 'happy-path', serial) ?? 'QA test', { timeout: 3_000 });
}

function observedProblems(seen: ReturnType<typeof watchPage>, before: ReturnType<typeof mark>) {
  const problems = [
    ...(seen.pageErrors.length > before.page ? ['The page reported a browser error.'] : []),
    ...(seen.serverErrors.length > before.server ? ['A request returned a server error.'] : []),
    ...(seen.failedRequests.length > before.failed ? ['A request did not complete.'] : []),
    ...(seen.consoleErrors.length > before.console ? ['The browser logged an error.'] : []),
  ];
  return problems;
}

function browserStatus(seen: ReturnType<typeof watchPage>, before: ReturnType<typeof mark>): QaStatus {
  if (seen.pageErrors.length > before.page || seen.serverErrors.length > before.server) return 'failed';
  return seen.consoleErrors.length > before.console || seen.failedRequests.length > before.failed ? 'warning' : 'passed';
}

async function explore(
  page: Page,
  context: QaContext,
  decider: ExploreDecider,
  starts: string[],
  limits: ExploreLimits,
  signal: AbortSignal,
) {
  const origin = new URL(context.appUrl!).origin;
  const seen = watchPage(page);
  const steps: QaStepResult[] = [];
  const visited = new Set<string>();
  const history: string[] = [];
  const acted = new Set<string>();
  const usage = { input: 0, output: 0 };
  let measuredCalls = 0;
  let turns = 0;
  let blockedNavigation: string | undefined;

  await page.context().route('**/*', (route) => {
    const request = route.request();
    const writes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
    if (writes && (!insideApp(request.url(), origin) || request.method() === 'DELETE')) return route.abort('blockedbyclient');
    if (request.isNavigationRequest() && !writes) {
      const path = appPath(request.url(), origin);
      if (!path || (!visited.has(path) && visited.size >= limits.maxPages)) {
        blockedNavigation = path ? 'The destination would exceed the page limit.' : 'The destination is outside ordinary flow testing.';
        return route.abort('blockedbyclient');
      }
    }
    return route.fallback();
  });

  let detail = 'The explorer finished the available starting pages.';
  let modelProblem: string | undefined;
  for (const start of starts) {
    if (signal.aborted || turns >= limits.maxSteps || visited.size >= limits.maxPages) break;
    if (visited.has(start)) continue;
    let before = mark(seen);
    const response = await page.goto(new URL(start, origin).href, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
    if (!response || response.status() >= 400) {
      const inaccessible = response && [401, 403].includes(response.status());
      steps.push({ kind: 'open', label: 'Open ' + start, status: inaccessible ? 'skipped' : 'warning', detail: inaccessible ? 'This page needs access.' : 'The page could not be opened.' });
      if (appPath(page.url(), origin) === start) visited.add(start);
      continue;
    }
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
    const openProblems = observedProblems(seen, before);
    steps.push({ kind: 'open', label: 'Open ' + start, status: browserStatus(seen, before), ...(openProblems[0] ? { detail: openProblems[0] } : {}) });

    while (true) {
      if (signal.aborted) break;
      const path = appPath(page.url(), origin);
      if (!path || (!visited.has(path) && visited.size >= limits.maxPages)) break;
      if (!visited.has(path)) {
        visited.add(path);
        context.log('  Exploring ' + path + ' with AI…');
        history.push('Opened ' + path + '.');
      }
      if (turns >= limits.maxSteps) break;
      const snapshot = await snapshotOf(page, path, observedProblems(seen, before), turns, origin);
      if (!snapshot.elements.length) {
        history.push(path + ' had no available controls.');
        break;
      }
      const turn = turns++;
      const decision = await decider.decide(snapshot, history.slice(-HISTORY_SIZE), signal);
      if (decision.usage) {
        usage.input += decision.usage.input;
        usage.output += decision.usage.output;
        measuredCalls++;
      }
      if (signal.aborted) break;
      if ('problem' in decision) {
        modelProblem = decision.problem;
        steps.push({ kind: 'result', label: 'Get the next action', status: 'skipped', detail: modelProblem, decidedBy: 'ai' });
        break;
      }
      if (decision.action === 'done') {
        history.push('Finished exploring ' + path + '.');
        break;
      }
      const choice = vetDecision(decision, snapshot);
      const label = typeof choice === 'string' ? 'Choose a control on ' + path
        : (decision.action === 'fill' ? 'Fill “' : 'Click “') + choice.name + '” on ' + path;
      const actionKey = typeof choice === 'string' ? '' : JSON.stringify([path, decision.action, choice.tag, choice.name, choice.href]);
      const skip = (reason: string) => {
        steps.push({ kind: 'result', label, status: 'skipped', detail: reason, decidedBy: 'ai' });
        history.push(label + ' was skipped. ' + reason);
      };
      if (typeof choice === 'string') {
        skip(choice);
        continue;
      }
      if (acted.has(actionKey) || (choice.href && !visited.has(choice.href) && visited.size >= limits.maxPages)) {
        skip(acted.has(actionKey) ? 'That action has already been tried.' : 'The destination would exceed the page limit.');
        continue;
      }
      if (appPath(page.url(), origin) !== path) continue;
      const refreshed = await snapshotOf(page, path, [], turn, origin);
      const current = vetDecision(decision, refreshed);
      if (typeof current === 'string' || JSON.stringify(current) !== JSON.stringify(choice) || signal.aborted) {
        skip('The control changed before it could be used.');
        continue;
      }

      before = mark(seen);
      blockedNavigation = undefined;
      acted.add(actionKey);
      const target = page.locator('[' + ATTRIBUTE + '="' + turn + '-' + choice.id + '"]').first();
      let actionError = '';
      try {
        if (decision.action === 'fill') await fillSample(target, choice, qaInputSeed(context, `explore:${actionKey}`));
        else await target.click({ timeout: 3_000 });
        await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
      } catch {
        actionError = 'The control could not be used.';
      }
      if (blockedNavigation) {
        skip(blockedNavigation);
        break;
      }
      const problems = observedProblems(seen, before);
      const observed = browserStatus(seen, before);
      const status: QaStatus = actionError && observed === 'passed' ? 'warning' : observed;
      const landed = appPath(page.url(), origin);
      const movement = landed && landed !== path ? 'Now on ' + landed + '.' : '';
      const evidence = [...seen.pageErrors.slice(before.page), ...seen.serverErrors.slice(before.server)].slice(0, 4);
      steps.push({
        kind: decision.action === 'fill' ? 'fill' : 'press', label, status,
        detail: [actionError || problems[0] || decision.reason, movement].filter(Boolean).join(' '),
        ...(evidence.length ? { evidence, reason: problems[0]!, fixHint: 'Check the browser error or server log for the action.' } : {}),
        decidedBy: 'ai',
      });
      history.push(label + ' ' + status + '. ' + [problems[0], movement].filter(Boolean).join(' '));
      await pause(context);
    }
    if (modelProblem) break;
  }

  if (signal.aborted) detail = context.signal?.aborted ? 'The run was stopped.' : 'The explorer ran out of time.';
  else if (modelProblem) detail = modelProblem;
  else if (turns >= limits.maxSteps) detail = 'The explorer reached its action limit.';
  else if (visited.size >= limits.maxPages) detail = 'The explorer reached its page limit.';
  const summary = visited.size + ' of ' + limits.maxPages + ' pages, ' + turns + ' of ' + limits.maxSteps + ' decisions';
  const tokens = measuredCalls ? ', ' + usage.input + ' input and ' + usage.output + ' output tokens' + (measuredCalls < turns ? ' from ' + measuredCalls + ' replies' : '') : '';
  return { steps, detail: detail + ' ' + summary + tokens + '.', summary: summary + tokens };
}

export const exploreRunner: QaRunner = {
  id: 'explore',
  title: 'AI explorer',
  unavailable: async (context) => {
    if (!context.ai) return 'Add --ai to let AI choose actions (needs ANTHROPIC_API_KEY or GEMINI_API_KEY).';
    if (!context.appUrl) return 'Give your running app’s address with --url.';
    if (!context.interact) return 'The explorer needs --for-real on a test copy of your app.';
    if (!startPages(context).length) return 'CodeDNA found no ordinary pages to start exploring.';
    return undefined;
  },
  plan: async (context) => {
    const { maxPages, maxSteps } = context.explore ?? DEFAULT_EXPLORE_LIMITS;
    return [{
      text: 'Let Claude follow ordinary flows on ' + context.appUrl + ' for up to ' + maxPages + ' pages and ' + maxSteps + ' decisions. The app’s paths, eligible control labels, and recent step results are sent to Anthropic. CodeDNA fills eligible forms with generated test data.',
      runsProjectCode: true,
    }];
  },
  run: async (context) => {
    const startedAt = new Date();
    const timeout = AbortSignal.timeout(context.timeoutMs);
    const signal = context.signal ? AbortSignal.any([timeout, context.signal]) : timeout;
    const browser = await launchBrowser();
    const release = closeOnAbort(browser, signal);
    const base = { id: 'explore:journey', title: 'AI explored the user flows', caseKind: 'explore' as const };
    let note = context.appUrl ?? '';
    let check: QaCheck;
    try {
      check = await browserCheck(browser, context, {
        base, ai: true, file: 'explore-journey',
        browserOptions: { serviceWorkers: 'block' },
        run: async ({ page, file }) => {
          const outcome = await explore(page, context, context.ai!, startPages(context), context.explore ?? DEFAULT_EXPLORE_LIMITS, signal);
          note = outcome.summary;
          const screenshot = file + '.jpg';
          const saved = !signal.aborted && appPath(page.url(), new URL(context.appUrl!).origin) && await page.screenshot({ path: join(context.root, '.codedna', 'qa', context.runId, screenshot), type: 'jpeg', quality: 60, timeout: 2_000 }).then(() => true, () => false);
          const checked = outcome.steps.some(({ kind }) => kind === 'press' || kind === 'fill');
          const status = worstStatus(outcome.steps.map((step) => step.status));
          return { ...base, detail: outcome.detail, steps: outcome.steps,
            status: !checked && status === 'passed' ? 'skipped' : status,
            ...(saved ? { screenshot: context.runId + '/' + screenshot } : {}),
          };
        },
      });
      if (signal.aborted && !check.steps?.length) check = { ...base, status: 'skipped', source: 'ai', detail: context.signal?.aborted ? 'The run was stopped.' : 'The explorer ran out of time.' };
    } finally {
      release();
      await browser.close().catch(() => undefined);
    }
    context.onCheck?.(check);
    return { runner: 'explore', title: 'AI explorer', status: check.status, checks: [check], note, startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime() };
  },
};
