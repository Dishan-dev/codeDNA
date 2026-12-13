import type { Feature } from './analysis.js';
import { quoteTestString as quote, testComment as comment, testPathPattern as pathPattern, testTriggerFor } from './qa-export.js';
import { expectTestFeedback, expectTestRecovery, fillTestForm, openTestPage, watchTestPage } from './qa-spec-helpers.js';
import type { QaCaseKind } from './qa.js';
import { featureStepFor, type QaCasePlan, type QaPlan } from './qa-plan.js';

export interface RegressionCase {
  testCase: QaCasePlan;
  /** A case to keep in the file with a note about what a maintainer needs to add. */
  fixme?: string;
}

export interface PlaywrightSpecInput {
  feature: Pick<Feature, 'title' | 'steps'>;
  plan: QaPlan;
  cases: readonly RegressionCase[];
  appUrl: string;
}

const refusalCases = new Set<QaCaseKind>(['empty', 'wrong-format', 'boundary', 'whitespace-only', 'duplicate']);
const faultCases = new Set<QaCaseKind>(['server-error', 'server-timeout', 'offline']);
const isPhone = (kind: QaCaseKind) => kind === 'mobile-reach' || kind === 'mobile-happy-path';
const isReach = (kind: QaCaseKind) => kind === 'reach' || kind === 'mobile-reach';
const indent = (lines: readonly string[], spaces: string) => lines.map((line) => line ? spaces + line : '');

function pathCheck(paths: readonly string[]): string {
  return 'new RegExp(' + quote('^(?:' + paths.map(pathPattern).join('|') + ')/?$') + ')';
}

function requestMatcher(plan: QaPlan): string {
  const request = plan.expectations.request;
  const method = request?.method ? 'request.method() === ' + quote(request.method) : "!['GET', 'HEAD', 'OPTIONS'].includes(request.method())";
  const path = request?.path ? ' && ' + pathCheck([request.path]) + '.test(new URL(request.url()).pathname)' : '';
  return '(request: Request) => new URL(request.url()).origin === start.origin && ' + method + path;
}

function testSource({ feature, plan, appUrl }: PlaywrightSpecInput, { testCase, fixme }: RegressionCase, number?: number): string[] {
  const { kind, title, expected } = testCase;
  const name = feature.title + ' — ' + title + (number === undefined ? '' : ' (' + number + ')');
  const result = featureStepFor(feature, isReach(kind) ? 'find' : 'result');
  const path = kind === 'deep-link' ? plan.expectations.destinations[0] : plan.page;
  const lines = ['// ' + comment(expected), ...(result ? ['// ' + comment(result.code.path) + ':' + result.code.highlightLine] : [])];
  if (fixme || !path || !plan.trigger) {
    return [...lines, 'test(' + quote(name) + ', async () => {', '  test.fixme(true, ' + quote(fixme ?? 'Add the start page and control for this flow.') + ');', '});'];
  }

  lines.push('test(' + quote(name) + ', async ({ page, baseURL }) => {',
    '  const start = new URL(' + quote(path) + ', baseURL ?? ' + quote(appUrl) + ');');
  if (kind === 'deep-link') {
    lines.push("  await openPage(page, start, false);", '  await expect(page).toHaveURL((url) => url.origin === start.origin && ' + pathCheck([path]) + ".test(url.pathname));", '});');
    return lines;
  }

  // Refreshing a draft should exercise the read-only browser path, including any autosave attempt.
  lines.push('  await openPage(page, start, ' + String(testCase.acts && kind !== 'refresh-midway') + ');',
    '  const trigger = ' + testTriggerFor(plan.trigger) + ';',
    '  await expect(trigger).toBeVisible();');

  if (isPhone(kind)) {
    lines.push('  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(2);');
    if (kind === 'mobile-reach') lines.push('  if (await trigger.isEnabled()) await trigger.click({ trial: true });');
  }
  if (isReach(kind)) return [...lines, '});'];
  lines.push('  const matchesRequest = ' + requestMatcher(plan) + ';', '  const run = watchPage(page, start.origin, matchesRequest);');

  const needsFeedback = (refusalCases.has(kind) && kind !== 'duplicate') || kind === 'negative-zero-decimal';
  const isFault = faultCases.has(kind);
  const fieldRules = JSON.stringify(plan.expectations.rules.filter((rule) => rule.field).map(({ field, kind, value }) => ({ field, kind, value })));
  if (plan.shape === 'form') {
    lines.push("  const sample = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);",
      '  ' + (kind === 'negative-zero-decimal' ? 'const invalidNumber = ' : '') + 'await fillForm(trigger, ' + quote(kind) + ', sample, ' + fieldRules + (number === undefined ? '' : ', ' + number) + ');');
  }
  if (needsFeedback || isFault) lines.push("  const before = await page.locator('body').innerText();");

  if (kind === 'refresh-midway') {
    return [...lines, '  const refreshed = await page.reload();', '  expect(refreshed?.ok()).toBe(true);',
      '  await expect(trigger).toBeVisible();', '  expect(run.requests).toHaveLength(0);', '  expect(run.crashes).toEqual([]);', '  expect(run.serverErrors).toEqual([]);', '});'];
  }

  if (isFault) {
    if (kind === 'offline') lines.push('  await page.context().setOffline(true);');
    else {
      const response = kind === 'server-error' ? "route.fulfill({ status: 500, json: { error: 'Simulated service error' } })" : "route.abort('timedout')";
      lines.push("  await page.route('**/*', (route) => matchesRequest(route.request()) ? " + response + ' : route.fallback());');
    }
    lines.push('  await trigger.click();', '  await expect.poll(() => run.requests.length).toBeGreaterThan(0);',
      '  await expectRecovery(page, before);', '  expect(run.crashes).toEqual([]);', '});');
    return lines;
  }

  if (plan.shape === 'link') {
    lines.push("  const href = await trigger.getAttribute('href');", "  test.skip(!href, 'Supply the expected destination for this link.');",
      '  const destination = new URL(href!, page.url());',
      "  test.skip(destination.origin !== start.origin, 'The link opens a different site.');",
      "  test.skip(/\\b(?:delete|remove|logout|signout|purchase|transfer|withdraw|reset)\\b/i.test(decodeURIComponent(destination.pathname)), 'This link can change data or end the session.');");
  }

  const happy = kind === 'happy-path' || kind === 'mobile-happy-path';
  lines.push('  await trigger.' + (kind === 'double-submit' ? 'dblclick' : 'click') + '();');
  if (plan.shape === 'link') {
    lines.push(plan.expectations.destinations.length
      ? '  await expect(page).toHaveURL((url) => url.origin === start.origin && ' + pathCheck(plan.expectations.destinations) + '.test(url.pathname));'
      : '  await expect(page).toHaveURL(destination.href);');
  } else if (happy || kind === 'back-after-submit' || kind === 'duplicate') {
    if (plan.expectations.request?.path || kind === 'duplicate') {
      lines.push('  await expect.poll(() => run.responses.length).toBeGreaterThan(0);',
        "  expect(run.responses[0]?.status(), 'The flow request should succeed').toBeLessThan(400);");
    }
    if (plan.expectations.destinations.length) {
      lines.push('  await expect(page).toHaveURL((url) => url.origin === start.origin && ' + pathCheck(plan.expectations.destinations) + '.test(url.pathname));');
    }
  }

  if (kind === 'duplicate') {
    lines.push('  const firstSends = run.responses.length;',
      '  const reopened = await page.goto(start.href);', '  expect(reopened?.ok()).toBe(true);',
      "  await fillForm(trigger, 'happy-path', sample, " + fieldRules + ');',
      "  const beforeDuplicate = await page.locator('body').innerText();",
      '  await trigger.click();', '  await expectFeedback(page, beforeDuplicate, true);',
      '  expect(run.responses.slice(firstSends).some((response) => response.status() < 400)).toBe(false);');
  } else if (kind === 'back-after-submit') {
    lines.push("  test.skip(page.url() === start.href, 'This form needs a destination to test browser Back.');",
      '  const sends = run.requests.length;',
      "  await page.route('**/*', (route) => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method()) ? route.fallback() : route.abort('blockedbyclient'));",
      '  await page.goBack();', '  await expect(page).toHaveURL(start.href);', '  await expect(trigger).toBeVisible();', '  expect(run.requests).toHaveLength(sends);');
  } else if (kind === 'double-submit') {
    lines.push('  await expect.poll(() => run.responses.length).toBeGreaterThan(0);', '  expect(run.requests).toHaveLength(1);');
  } else if (kind === 'negative-zero-decimal') {
    lines.push('  if (invalidNumber) {', '    await expectFeedback(page, before, true);',
      '    expect(run.responses.some((response) => response.status() < 400)).toBe(false);', '  }');
  } else if (refusalCases.has(kind)) {
    lines.push('  await expectFeedback(page, before, true);',
      '  expect(run.responses.some((response) => response.status() < 400)).toBe(false);');
  }
  lines.push('  expect(run.crashes).toEqual([]);', '  expect(run.serverErrors).toEqual([]);', '});');
  return lines;
}

/** One readable spec per discovered flow. The emitted tests depend only on Playwright. */
export function playwrightSpecFor(input: PlaywrightSpecInput): string {
  const active = input.cases.filter(({ fixme }) => !fixme && input.plan.trigger && input.plan.page).map(({ testCase }) => testCase.kind);
  const watch = active.some((kind) => !isReach(kind) && kind !== 'deep-link');
  const form = input.plan.shape === 'form' && watch;
  const phone = input.cases.some(({ testCase }) => isPhone(testCase.kind));
  const imports = ['test', ...(active.length ? ['expect', 'type Page'] : []), ...(phone ? ['devices'] : []), ...(form ? ['type Locator'] : []), ...(watch ? ['type Request', 'type Response'] : [])];
  const lines = ['import { ' + imports.join(', ') + " } from '@playwright/test';", '', '// Exported by CodeDNA. Edit this spec as your app changes.'];
  const render = (item: RegressionCase) => {
    if (item.testCase.kind === 'negative-zero-decimal' && !item.fixme) return [-1, 0, 1.5].flatMap((number) => [...testSource(input, item, number), '']);
    return [...testSource(input, item), ''];
  };

  for (const item of input.cases.filter(({ testCase }) => !isPhone(testCase.kind))) lines.push('', ...render(item).slice(0, -1));
  if (phone) {
    lines.push('', "test.describe('iPhone 13', () => {",
      "  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['iPhone 13']!;",
      '  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });');
    for (const item of input.cases.filter(({ testCase }) => isPhone(testCase.kind))) lines.push('', ...indent(render(item).slice(0, -1), '  '));
    lines.push('});');
  }
  if (active.length) lines.push('', openTestPage);
  if (watch) lines.push('', watchTestPage);
  if (form) lines.push('', fillTestForm);
  if (active.some((kind) => refusalCases.has(kind) || kind === 'negative-zero-decimal')) lines.push('', expectTestFeedback);
  if (active.some((kind) => faultCases.has(kind))) lines.push('', expectTestRecovery);
  return lines.join('\n') + '\n';
}
