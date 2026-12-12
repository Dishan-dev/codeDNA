/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Parts of this file run inside the page (page.evaluate), so they use the browser's types.
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, Locator, Page } from 'playwright-core';
import { boundaryRules, featureStepFor, isDestructiveFlow, qaPlanFor, ruleText, worstStatus, type Feature, type QaCasePlan, type QaCheck, type QaHttp, type QaPlan, type QaStatus, type QaStepKind, type QaStepResult, type QaSuite, type ValidationRule } from '@codedna/shared';
import { closeOnAbort, explainNavigationError, findTrigger, launchBrowser, mark, openSession, pageStatusOf, pause, watchPage, type WatchMark } from './browser.js';
import type { QaContext, QaRunner } from './types.js';
import { readApiFields, specValue } from './inputs.js';

/** A field of the form the trigger sits in, read from the live page. */
export interface FormField {
  index: number;
  tag: 'input' | 'textarea' | 'select';
  type: string;
  name: string;
  label: string;
  required: boolean;
  minLength?: number;
  maxLength?: number;
  min?: string;
  max?: string;
}

export const FIELDS = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=image]), textarea, select';
const LONG = 5_000;

/** The wrong value for a field with a format (email, link, phone, a number typed as text). */
export function wrongFormatOf(field: FormField): string | undefined {
  const hint = `${field.type} ${field.name} ${field.label}`.toLowerCase();
  if (field.type === 'email' || /e-?mail/.test(hint)) return 'not-an-email';
  if (field.type === 'url') return 'not a link';
  if (field.type === 'tel' || /phone|mobile/.test(hint)) return 'abc';
  if (field.type !== 'number' && /\b(?:amount|age|qty|quantity|price|count)\b/.test(hint)) return 'abc';
  return undefined;
}

/**
 * The value to type for one field in one case. Made-up test data only: never a real person,
 * email address or card. Shaped by the field's type, name and limits.
 */
export function valueFor(field: FormField, kind: QaCasePlan['kind'], serial: number): string | undefined {
  const hint = `${field.type} ${field.name} ${field.label}`.toLowerCase();
  const isEmail = field.type === 'email' || /e-?mail/.test(hint);
  const isNumber = field.type === 'number' || field.type === 'range' || /\b(?:amount|age|qty|quantity|price|count)\b/.test(hint);
  // A select gets a real option, except when the form is sent empty.
  if (field.tag === 'select') return kind === 'empty' ? undefined : '';
  if (kind === 'empty') return '';
  // Signing out and sending the same details again use normal, valid values.
  if (kind === 'duplicate' || kind === 'signed-out') return valueFor(field, 'happy-path', serial);
  if (kind === 'too-long') return isNumber && field.type === 'number' ? '9'.repeat(40) : 'x'.repeat(LONG);
  if (kind === 'emoji-unicode') return isEmail ? `qa😀${serial}@example.test` : isNumber && field.type === 'number' ? undefined : 'Ünïcødé 测试 😀 مرحبا';
  // Wrong formats: only the format fields are wrong and the rest stay valid, so the format is what's tested.
  if (kind === 'wrong-format') return wrongFormatOf(field) ?? valueFor(field, 'happy-path', serial);
  // A normal, valid value.
  let value = 'QA test';
  if (isEmail) value = `qa+${serial}@example.test`;
  else if (field.type === 'password' || /password/.test(hint)) value = 'Qa-Test-1234!';
  else if (isNumber) value = field.min && Number(field.min) > 0 ? field.min : '1';
  else if (field.type === 'tel' || /phone|mobile/.test(hint)) value = '+15550100';
  else if (field.type === 'url' || /website|url/.test(hint)) value = 'https://example.test';
  else if (field.type === 'date') value = '2030-01-15';
  else if (/\bname\b|first|last|full/.test(hint)) value = 'QA Tester';
  else if (/zip|postal/.test(hint)) value = '12345';
  else if (/nic|id ?number/.test(hint)) value = '200012345678';
  else if (field.tag === 'textarea' || /message|comment|description|note/.test(hint)) value = 'This is a QA test message.';
  return field.maxLength && field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
}

export async function readFields(form: Locator): Promise<FormField[]> {
  return form.evaluate((element, selector) => {
    const items = [...element.querySelectorAll(selector)] as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];
    return items.map((item, index) => {
      const label = (item.labels?.[0]?.innerText ?? item.getAttribute('aria-label') ?? item.getAttribute('placeholder') ?? item.name ?? '').trim();
      const maxLength = 'maxLength' in item && item.maxLength > 0 ? item.maxLength : undefined;
      const minLength = 'minLength' in item && item.minLength > 0 ? item.minLength : undefined;
      return {
        index,
        tag: item.tagName.toLowerCase() as 'input' | 'textarea' | 'select',
        type: item instanceof HTMLInputElement ? item.type : item.tagName.toLowerCase(),
        name: item.name || item.id || '',
        label: label.slice(0, 60),
        required: item.required,
        ...(minLength ? { minLength } : {}),
        ...(maxLength ? { maxLength } : {}),
        ...(item.getAttribute('min') ? { min: item.getAttribute('min')! } : {}),
        ...(item.getAttribute('max') ? { max: item.getAttribute('max')! } : {}),
      };
    });
  }, FIELDS);
}

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The code's rule for a field, matched by its name or label ("quantity", "Your email"). */
export function ruleFor(field: FormField, rules: readonly ValidationRule[]): ValidationRule | undefined {
  const names = [field.name, field.label].map(normal).filter(Boolean);
  return boundaryRules(rules).find((rule) => rule.field && names.some((name) => name === normal(rule.field!) || name.includes(normal(rule.field!))));
}

/**
 * A value just past a field's limit: one character short of a minimum length, one over a
 * maximum, one below a number's minimum. The code's own rule wins over the field's attributes.
 * Undefined when the field has no limit to step past.
 */
export function boundaryValueFor(field: FormField, rules: readonly ValidationRule[]): { value: string; because: string } | undefined {
  const rule = ruleFor(field, rules);
  if (rule?.value !== undefined) {
    if (rule.kind === 'min-length' && rule.value > 1) return { value: 'x'.repeat(rule.value - 1), because: `the code says ${ruleText(rule)}` };
    if (rule.kind === 'max-length') return { value: 'x'.repeat(rule.value + 1), because: `the code says ${ruleText(rule)}` };
    if (rule.kind === 'min') return { value: String(rule.value - 1), because: `the code says ${ruleText(rule)}` };
    if (rule.kind === 'max') return { value: String(rule.value + 1), because: `the code says ${ruleText(rule)}` };
  }
  const name = `“${field.label || field.name || 'a field'}”`;
  if (field.minLength && field.minLength > 1) return { value: 'x'.repeat(field.minLength - 1), because: `${name} asks for at least ${field.minLength} characters` };
  if (field.min !== undefined && field.min !== '' && Number.isFinite(Number(field.min))) return { value: String(Number(field.min) - 1), because: `${name} has a minimum of ${field.min}` };
  if (field.max !== undefined && field.max !== '' && Number.isFinite(Number(field.max))) return { value: String(Number(field.max) + 1), because: `${name} has a maximum of ${field.max}` };
  return undefined;
}

/** Text that looks like the app telling the person what's wrong, which wasn't there before. */
export async function feedbackOn(page: Page, before: string[]): Promise<string | undefined> {
  return page
    .evaluate((earlier) => {
      const invalid = document.querySelector<HTMLInputElement>('input:invalid, textarea:invalid, select:invalid');
      if (invalid?.validationMessage) return `The browser stopped it: “${invalid.validationMessage}”`;
      const alerts = [...document.querySelectorAll<HTMLElement>('[role=alert], [aria-live]')].filter((element) => !element.id.includes('route-announcer') && element.tagName !== 'NEXT-ROUTE-ANNOUNCER').map((element) => element.innerText.trim()).filter(Boolean);
      if (alerts.length) return `It said: “${alerts[0]!.slice(0, 140)}”`;
      const known = new Set(earlier);
      const fresh = document.body.innerText.split('\n').map((line) => line.trim()).filter((line) => line && !known.has(line));
      const message = fresh.find((line) => line.length < 160 && /\b(?:required|invalid|must|please|error|enter a|enter your|too (?:long|short)|at least|not valid|incorrect|failed|missing)\b/i.test(line));
      if (message) return `It said: “${message}”`;
      if (document.querySelector('[aria-invalid=true]')) return 'A field was marked as wrong.';
      return undefined;
    }, before)
    .catch(() => undefined);
}

export const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};
export const matches = (path: string, pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}/?$`).test(path);

interface CaseRun {
  /** The case didn't apply here (e.g. no field with a format to get wrong). */
  skipped?: boolean;
  steps: QaStepResult[];
  inputs: Record<string, string>;
  evidence: string[];
  detail: string;
}

/** Run one case of one feature as a person would, step by step, and judge each step. */
async function runCase(browser: Browser, context: QaContext, feature: Feature, plan: QaPlan, testCase: QaCasePlan, shotPath: string, serial: number): Promise<CaseRun> {
  const steps: QaStepResult[] = [];
  const inputs: Record<string, string> = {};
  const evidence: string[] = [];
  const add = (kind: QaStepKind, label: string, status: QaStatus, detail?: string, http?: QaHttp) => {
    const traced = featureStepFor(feature, kind);
    steps.push({ kind, label, status, ...(detail ? { detail } : {}), ...(http ? { http } : {}), ...(traced ? { featureStepId: traced.id } : {}) });
  };
  const stopHere = (rest: [QaStepKind, string][]) => rest.forEach(([kind, label]) => add(kind, label, 'skipped', 'Not reached.'));
  const trigger = plan.trigger!;
  const triggerName = `“${trigger.label}”`;
  const later: [QaStepKind, string][] = [
    ...(plan.shape === 'form' ? ([['fill', 'Fill in the form']] as [QaStepKind, string][]) : []),
    ['press', `${trigger.verb === 'press' ? 'Press' : 'Click'} ${triggerName}`],
    ...(plan.expectations.sendsData || plan.expectations.request ? ([['request', 'Send to the server'], ['server', 'Server answers']] as [QaStepKind, string][]) : []),
    ['result', 'What happens next'],
  ];
  // Each case starts fresh: no cookies or storage from the last one.
  const session = await openSession(browser, context);
  const page = await session.newPage();
  const seen = watchPage(page);
  const shoot = () => page.screenshot({ path: shotPath, type: 'jpeg', quality: 60 }).catch(() => undefined);
  try {
    // 1. Open the page.
    const url = new URL(plan.page!, context.appUrl).toString();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch((error: Error) => error);
    if (response instanceof Error || (response && response.status() >= 400)) {
      add('open', `Open ${plan.page}`, 'failed', response instanceof Error ? explainNavigationError(response.message, url) : pageStatusOf(response.status()).detail);
      stopHere([['find', `Find ${triggerName}`], ...(testCase.kind === 'reach' ? [] : later)]);
      await shoot();
      return { steps, inputs, evidence, detail: 'The page didn’t open.' };
    }
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
    const landed = pathOf(page.url());
    if (landed !== plan.page && landed !== `${plan.page}/`) {
      if (testCase.kind === 'signed-out') {
        add('open', `Open ${plan.page}`, 'passed', `It sent the browser to ${landed}: signed-out visitors can’t use this page.`);
        stopHere([['find', `Find ${triggerName}`], ...later]);
        await shoot();
        return { steps, inputs, evidence, detail: `Protected: signed-out visitors are sent to ${landed}.` };
      }
      add('open', `Open ${plan.page}`, 'warning', `It sent the browser to ${landed} — this page probably needs you to sign in.`);
      stopHere([['find', `Find ${triggerName}`], ...(testCase.kind === 'reach' ? [] : later)]);
      await shoot();
      return { steps, inputs, evidence, detail: `Sent to ${landed}: it probably needs sign-in, which QA can’t do yet.` };
    }
    add('open', `Open ${plan.page}`, seen.pageErrors.length || seen.serverErrors.length ? 'failed' : 'passed', seen.pageErrors[0] ?? seen.serverErrors[0]);

    // 2. Find what starts the flow.
    let control = await findTrigger(page, trigger);
    if (!control) {
      add('find', `Find ${triggerName}`, 'warning', 'Not visible. It may show only after signing in, picking something, or opening a menu.');
      if (testCase.kind !== 'reach') stopHere(later);
      await shoot();
      return { steps, inputs, evidence, detail: `${triggerName} wasn’t visible on ${plan.page}.` };
    }
    add('find', `Find ${triggerName}`, 'passed');
    if (testCase.kind === 'reach') {
      await shoot();
      return { steps, inputs, evidence, detail: `${triggerName} is on ${plan.page}.` };
    }

    // 3. Fill in the form.
    let fields: FormField[] = [];
    const formRef = { current: control.locator('xpath=ancestor::form[1]') };
    const inForm = (await formRef.current.count().catch(() => 0)) > 0;
    const rules = plan.expectations.rules;
    let boundaryNote = '';
    const fillForm = async (): Promise<number> => {
      const boxes = inForm ? formRef.current.locator(FIELDS) : undefined;
      let filled = 0;
      for (const field of fields) {
        const edge = testCase.kind === 'boundary' ? boundaryValueFor(field, rules) : undefined;
        if (edge && !boundaryNote) boundaryNote = edge.because;
        // The API's own description of a field (its example, allowed values, format) comes first for valid data.
        const valid = testCase.kind === 'happy-path' || testCase.kind === 'duplicate' || testCase.kind === 'signed-out' || testCase.kind === 'double-submit';
        const described = valid && field.tag !== 'select' ? specValue(field.name, context.apiFields, serial) : undefined;
        const value = edge?.value ?? described ?? valueFor(field, testCase.kind === 'boundary' ? 'happy-path' : testCase.kind, serial);
        if (value === undefined || !boxes) continue;
        const box = boxes.nth(field.index);
        try {
          if (field.tag === 'select') {
            const options = await box.locator('option').evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value).filter(Boolean));
            if (options[0]) await box.selectOption(options[0], { timeout: 2_000 });
            inputs[field.label || field.name || `field ${field.index + 1}`] = options[0] ?? '';
          } else {
            await box.fill(value, { timeout: 2_000 });
            inputs[field.label || field.name || `field ${field.index + 1}`] = value.length > 60 ? `${value.slice(0, 20)}… (${value.length} characters)` : value;
          }
          filled++;
        } catch {
          // A field that refuses this value (a number box and letters) is itself the browser saying no.
        }
      }
      return filled;
    };
    if (plan.shape === 'form') {
      if (inForm) fields = await readFields(formRef.current).catch(() => []);
      if (testCase.kind === 'wrong-format' && !fields.some((field) => wrongFormatOf(field))) {
        add('fill', 'Fill in the form', 'skipped', 'No field here has a format to get wrong (email, number, phone, link).');
        return { steps, inputs, evidence, detail: 'No fields with a format to test.', skipped: true };
      }
      if (testCase.kind === 'boundary' && !fields.some((field) => boundaryValueFor(field, rules))) {
        add('fill', 'Fill in the form', 'skipped', 'No field here has a limit to step past (a minimum, maximum or length rule).');
        return { steps, inputs, evidence, detail: 'No limits to test: the code and the form set none CodeDNA could find.', skipped: true };
      }
      // Same details again: send them once first, then open the page fresh for the real try.
      if (testCase.kind === 'duplicate') {
        await fillForm();
        try {
          await control.click({ timeout: 3_000 });
          await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
          await page.waitForTimeout(500);
          add('press', 'Send the details a first time', 'passed');
        } catch (error) {
          add('press', 'Send the details a first time', 'failed', `It couldn’t be pressed: ${(error as Error).message.split('\n')[0]}`);
          await shoot();
          return { steps, inputs, evidence, detail: 'The first send didn’t work, so sending twice couldn’t be tried.' };
        }
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => undefined);
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
        const again = await findTrigger(page, trigger);
        if (!again) {
          add('find', `Find ${triggerName} again`, 'warning', 'After the first send it wasn’t on the page any more.');
          await shoot();
          return { steps, inputs, evidence, detail: 'The form wasn’t there for a second try.' };
        }
        control = again;
        const freshForm = control.locator('xpath=ancestor::form[1]');
        if ((await freshForm.count().catch(() => 0)) > 0) {
          fields = await readFields(freshForm).catch(() => fields);
          formRef.current = freshForm;
        }
      }
      const filled = await fillForm();
      add('fill', fields.length ? `Fill in ${filled} of ${fields.length} field${fields.length === 1 ? '' : 's'}${testCase.kind === 'duplicate' ? ' (the same details)' : ''}` : 'Fill in the form', fields.length ? 'passed' : 'warning', fields.length ? (boundaryNote ? `Just past the limit: ${boundaryNote}.` : undefined) : 'No fields were found around the button.');
    }

    // 4. Press it.
    const before: WatchMark = mark(seen);
    const pageText = await page.evaluate(() => document.body.innerText.split('\n').map((line) => line.trim()).filter(Boolean)).catch(() => [] as string[]);
    const urlBefore = pathOf(page.url());
    try {
      if (testCase.kind === 'double-submit') await control.dblclick({ timeout: 3_000 });
      else await control.click({ timeout: 3_000 });
      add('press', `${trigger.verb === 'press' ? 'Press' : 'Click'} ${triggerName}`, 'passed');
    } catch (error) {
      add('press', `${trigger.verb === 'press' ? 'Press' : 'Click'} ${triggerName}`, 'failed', `It couldn’t be pressed: ${(error as Error).message.split('\n')[0]}`);
      stopHere(later.filter(([kind]) => kind !== 'fill' && kind !== 'press'));
      await shoot();
      return { steps, inputs, evidence, detail: `${triggerName} couldn’t be pressed.` };
    }
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(500);

    // 5–7. Judge what happened.
    const sent = seen.sent.slice(before.sent);
    const serverErrors = seen.serverErrors.slice(before.server);
    const crashes = seen.pageErrors.slice(before.page);
    const failed = seen.failedRequests.slice(before.failed);
    evidence.push(...crashes, ...serverErrors, ...failed, ...seen.consoleErrors.slice(before.console));
    const feedback = await feedbackOn(page, pageText);
    const landedAfter = pathOf(page.url());
    const moved = landedAfter !== urlBefore;
    const wanted = plan.expectations.request;
    const matching = wanted ? sent.filter((item) => (!wanted.method || item.method === wanted.method) && (!wanted.path || matches(pathOf(item.url), wanted.path))) : sent;
    const accepted = matching.some((item) => item.status !== undefined && item.status < 400);
    const shouldRefuse = testCase.kind === 'empty' || testCase.kind === 'wrong-format' || testCase.kind === 'boundary' || testCase.kind === 'signed-out';
    const signInPage = /(?:^|\/)(?:log-?in|sign-?in|auth)(?:\/|$)/i;
    const toSignIn = signInPage.test(landedAfter) && !signInPage.test(urlBefore);
    const refusedStatus = matching.some((item) => item.status === 401 || item.status === 403);
    const unanswered = matching.filter((item) => item.status === undefined);
    let detail = '';

    if (plan.expectations.sendsData || wanted) {
      // What the test really sent: the request, its answer and the field names it carried.
      const first = matching[0];
      const recorded: QaHttp | undefined = first ? { method: first.method, url: first.url, ...(first.status !== undefined ? { status: first.status } : {}), ...(first.fields?.length ? { sent: first.fields } : {}) } : undefined;
      if (matching.length) add('request', 'Send to the server', shouldRefuse && accepted && !feedback ? 'warning' : 'passed', `${first!.method} ${pathOf(first!.url)}${matching.length > 1 ? ` (sent ${matching.length} times)` : ''}${first!.fields?.length ? ` with ${first!.fields.join(', ')}` : ''}`, recorded);
      else if (shouldRefuse) add('request', 'Send to the server', 'passed', 'Nothing was sent — good, the data was stopped first.');
      else add('request', 'Send to the server', feedback ? 'warning' : 'failed', feedback ? `Nothing was sent. ${feedback}` : `Nothing was sent${wanted?.path ? ` to ${wanted.path}` : ''}, and no message said why.`);
      if (serverErrors.length) add('server', 'Server answers', 'failed', `The server answered with an error: ${serverErrors[0]}`, recorded);
      else if (failed.length) add('server', 'Server answers', 'failed', `The request didn’t get an answer: ${failed[0]}`);
      else if (unanswered.length === matching.length && matching.length) add('server', 'Server answers', 'warning', `No answer came back within the wait for ${first!.method} ${pathOf(first!.url)}. The server may be slow or stuck.`, recorded);
      else if (matching.length) add('server', 'Server answers', testCase.kind === 'happy-path' && !accepted ? 'warning' : 'passed', `Answered ${matching.map((item) => item.status ?? '…').join(', ')}.`, recorded);
      else add('server', 'Server answers', 'skipped', 'Nothing was sent.');
    }

    let result: QaStatus = 'passed';
    if (crashes.length) [result, detail] = ['failed', `The page crashed: ${crashes[0]}`];
    else if (serverErrors.length || failed.length) [result, detail] = ['failed', 'The server failed on this input.'];
    else if (testCase.kind === 'signed-out') {
      if (toSignIn) detail = `Protected: it sent you to ${pathOf(page.url())} to sign in.`;
      else if (refusedStatus) detail = `Protected: the server refused (${matching.find((item) => item.status === 401 || item.status === 403)!.status}).`;
      else if (feedback) detail = `Refused with a message. ${feedback}`;
      else if (accepted) [result, detail] = ['failed', 'It worked without signing in: the server said OK. The code checks sign-in, but this path got through.'];
      else detail = 'Nothing was done without signing in.';
    } else if (testCase.kind === 'duplicate') {
      if (feedback) detail = `The second send was refused with a message. ${feedback}`;
      else if (accepted) [result, detail] = ['warning', 'The same details were accepted a second time with no message. If they should be unique (like an email), the app should say so.'];
      else detail = 'The second send wasn’t accepted.';
    } else if (testCase.kind === 'double-submit') {
      const count = matching.length;
      [result, detail] = count > 1 ? ['warning', `Pressing twice sent ${count} requests. Disable the button while it sends.`] : ['passed', count ? 'Sent once.' : 'Nothing was sent, so double sending couldn’t happen here.'];
    } else if (shouldRefuse) {
      if (feedback) detail = `Refused with a message. ${feedback}`;
      else if (accepted) [result, detail] = ['failed', `It accepted ${testCase.kind === 'empty' ? 'empty' : testCase.kind === 'boundary' ? 'a value past the limit' : 'wrongly formatted'} data: the server said OK and no message was shown.${testCase.kind === 'boundary' && boundaryNote ? ` (${boundaryNote}.)` : ''}`];
      else if (!sent.length && !moved) [result, detail] = ['warning', 'Nothing happened and no message said what was wrong.'];
      else detail = 'Nothing bad was accepted.';
    } else if (testCase.kind === 'happy-path') {
      const allowed = plan.expectations.destinations;
      if (toSignIn && plan.expectations.needsSignIn) [result, detail] = ['warning', `It asked you to sign in at ${landedAfter} before completing this flow.`];
      else if (moved && allowed.length && !allowed.some((target) => matches(landedAfter, target))) [result, detail] = ['warning', `It went to ${landedAfter}; the code sends people to ${allowed.join(' or ')}.`];
      else if (moved) detail = `It went on to ${landedAfter}.`;
      else if (feedback) [result, detail] = ['warning', `It stayed on the page. ${feedback} Our test values may not fit this form.`];
      else if (matching.length && !accepted) [result, detail] = ['warning', refusalOf(matching, unanswered.length)];
      else if (allowed.length) [result, detail] = ['warning', `It stayed on ${landedAfter}. The expected next page was ${allowed.join(' or ')}.`];
      else detail = matching.length ? 'Sent and answered without errors.' : 'Ran without errors.';
    } else detail = 'Handled without errors.';
    add('result', 'What happens next', result, detail);
    await shoot();
    return { steps, inputs, evidence: evidence.slice(0, 8), detail };
  } finally {
    await session.close().catch(() => undefined);
  }
}

/** Why a send with good test data wasn't accepted, in words a person can act on. */
export function refusalOf(answers: readonly { status?: number }[], unanswered: number): string {
  if (unanswered === answers.length) return 'It was sent, but no answer came back, so CodeDNA can’t say it worked.';
  const status = answers.find((item) => item.status !== undefined && item.status >= 400)?.status;
  if (status === 401) return 'The server refused (401): it needs you to be signed in. Give a test account so the run can sign in first.';
  if (status === 403) return 'The server refused (403): this account isn’t allowed to do this. Use a test account with the right access.';
  if (status === 404) return 'The server answered 404: the address it sent to wasn’t found.';
  return `The server refused the test data (${String(status)}). Our test values may not fit what it expects, so this isn’t a pass.`;
}

const MAX_FEATURES = 60;

/** The flows a run covers: main tasks first, then the small details (or only the ones asked for). */
export function flowTargets(features: readonly Feature[], only?: readonly string[]): Feature[] {
  if (only) {
    const selected = new Set(only);
    features = features.filter((feature) => selected.has(feature.id));
  }
  const main = features.filter((feature) => feature.importance !== 'detail');
  const details = features.filter((feature) => feature.importance === 'detail');
  const ordered = [...main, ...details];
  return only ? ordered : ordered.slice(0, MAX_FEATURES);
}

const slug = (text: string) => text.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'x';

/** Runs every traced flow in a real browser, case by case, step by step. */
export const flowsRunner: QaRunner = {
  id: 'flows',
  title: 'Flows',
  unavailable: async (context) => {
    if (!context.appUrl) return 'Give your running app’s address with --url, for example --url http://localhost:3000.';
    if (!flowTargets(context.bundle.features, context.featureIds).some((feature) => !qaPlanFor(feature).unavailable)) return 'CodeDNA found no flows it can start by itself.';
    return undefined;
  },
  plan: async (context) => {
    const runnable = flowTargets(context.bundle.features, context.featureIds).filter((feature) => !qaPlanFor(feature).unavailable);
    const flows = `${runnable.length} flow${runnable.length === 1 ? '' : 's'}`;
    return context.interact
      ? [{ text: `Run ${flows} on ${context.appUrl} as a person would: fill forms with test data, press their buttons, then try them empty, with wrong formats, very long text, emoji and a double press. This sends data to that app — use a test copy. Deleting, paying, transferring and signing out are always skipped.`, runsProjectCode: true }]
      : [{ text: `Check that ${flows} on ${context.appUrl} can be reached and their links work. Nothing is sent (add --for-real to run them fully)`, runsProjectCode: false }];
  },
  run: async (given): Promise<QaSuite> => {
    const startedAt = new Date();
    // A full run types data into forms: the project's OpenAPI file, when it has one, says what's valid.
    const api = given.interact && !given.apiFields ? await readApiFields(given.root) : undefined;
    if (api) given.log(`  Using ${api.file} for valid values (${api.fields.size} fields).`);
    const context: QaContext = api ? { ...given, apiFields: api.fields } : given;
    const folder = join(context.root, '.codedna', 'qa', context.runId);
    await mkdir(folder, { recursive: true });
    const browser = await launchBrowser(undefined, !context.showBrowser);
    const release = closeOnAbort(browser, context.signal);
    const checks: QaCheck[] = [];
    const deadline = Date.now() + context.timeoutMs;
    let serial = 0;
    const record = (check: QaCheck) => {
      checks.push(check);
      context.onCheck?.(check);
    };
    try {
      for (const feature of flowTargets(context.bundle.features, context.featureIds)) {
        const plan = qaPlanFor(feature);
        if (plan.unavailable) {
          record({ id: `flow:${feature.id}:reach`, title: feature.title, status: 'skipped', caseKind: 'reach', featureId: feature.id, ...(feature.page ? { page: feature.page } : {}), detail: plan.unavailable });
          continue;
        }
        context.log(`  ${feature.title}…`);
        const destructive = isDestructiveFlow(feature, plan.trigger);
        for (const testCase of plan.cases) {
          const id = `flow:${feature.id}:${testCase.kind}`;
          const base = { id, title: `${feature.title} — ${testCase.title}`, caseKind: testCase.kind, featureId: feature.id, page: plan.page!, expected: testCase.expected };
          if (testCase.acts && !context.interact) continue;
          if (testCase.acts && destructive) {
            record({ ...base, status: 'skipped', detail: 'Skipped on purpose: it could change data in a way that can’t be undone.' });
            continue;
          }
          if (context.signal?.aborted || Date.now() > deadline) {
            record({ ...base, status: 'skipped', detail: context.signal?.aborted ? 'Skipped: the run was stopped.' : 'Skipped: the run ran out of time.' });
            continue;
          }
          context.onCase?.(feature.id, testCase.kind);
          const file = `${slug(feature.title)}-${feature.id.slice(-6).replace(/[^a-z0-9]/gi, '')}-${testCase.kind}.jpg`;
          const started = Date.now();
          const outcome = await runCase(browser, context, feature, plan, testCase, join(folder, file), ++serial).catch((error: Error) => error);
          // Stopping closes the browser mid-case: what it saw by then is not a result.
          if (context.signal?.aborted) {
            record({ ...base, status: 'skipped', detail: 'Skipped: the run was stopped while this case was running.', durationMs: Date.now() - started });
            continue;
          }
          if (outcome instanceof Error) {
            record({ ...base, status: 'failed', detail: `CodeDNA couldn’t run this case: ${outcome.message.split('\n')[0]}`, durationMs: Date.now() - started });
            continue;
          }
          record({
            ...base,
            status: outcome.skipped ? 'skipped' : worstStatus(outcome.steps.map((step) => step.status).filter((status) => status !== 'skipped')),
            detail: outcome.detail,
            steps: outcome.steps,
            ...(Object.keys(outcome.inputs).length ? { inputs: outcome.inputs } : {}),
            ...(outcome.evidence.length ? { evidence: outcome.evidence } : {}),
            // Only point at a screenshot that was really saved.
            ...((await access(join(folder, file)).then(() => true, () => false)) ? { screenshot: `${context.runId}/${file}` } : {}),
            durationMs: Date.now() - started,
          });
          await pause(context);
        }
      }
    } finally {
      release();
      await browser.close().catch(() => undefined);
    }
    return { runner: 'flows', title: 'Flows', status: worstStatus(checks.map((check) => check.status)), note: context.appUrl ?? '', checks, startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime() };
  },
};
