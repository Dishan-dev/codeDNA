/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Parts of this file run inside the page (page.evaluate), so they use the browser's types.
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright-core';
import { boundaryRules, featureStepFor, isDestructiveFlow, isParameterizedPage, qaPlanFor, ruleText, worstStatus, type Feature, type QaCasePlan, type QaCheck, type QaHttp, type QaPlan, type QaStatus, type QaStepKind, type QaStepResult, type QaSuite, type ValidationRule } from '@codedna/shared';
import { closeOnAbort, explainNavigationError, findTrigger, launchBrowser, mark, pageStatusOf, pause, watchPage, type SentRequest, type WatchMark } from './browser.js';
import { browserCheck } from './case-runner.js';
import { qaInputSeed } from './config.js';
import { blockWrites, directPage, installFault, isFault, isMobileCase, mobileProblem, phoneOptions, waitForRecovery } from './deep-cases.js';
import { discoverFlowPages } from './flow-pages.js';
import { generatedInputs, type GeneratedInputs } from './generated-inputs.js';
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
export function wrongFormatOf(field: FormField, serial?: number): string | undefined {
  const hint = `${field.type} ${field.name} ${field.label}`.toLowerCase();
  if (field.type === 'email' || /e-?mail/.test(hint)) return serial === undefined ? 'not-an-email' : `not-an-email-${serial}`;
  if (field.type === 'url') return 'not a link';
  if (field.type === 'tel' || /phone|mobile/.test(hint)) return 'abc';
  if (field.type !== 'number' && /\b(?:amount|age|qty|quantity|price|count)\b/.test(hint)) return 'abc';
  return undefined;
}

/**
 * The value to type for one field in one case. Made-up test data only: never a real person,
 * email address or card. Shaped by the field's type, name and limits.
 */
export function valueFor(field: FormField, kind: QaCasePlan['kind'], serial: number, sample?: GeneratedInputs): string | undefined {
  const hint = `${field.type} ${field.name} ${field.label}`.toLowerCase();
  const isEmail = field.type === 'email' || /e-?mail/.test(hint);
  const isNumber = field.type === 'number' || field.type === 'range' || /\b(?:amount|age|qty|quantity|price|count)\b/.test(hint);
  // A select gets a real option, except when the form is sent empty.
  if (field.tag === 'select') return kind === 'empty' ? undefined : '';
  if (kind === 'empty') return '';
  // Signing out and sending the same details again use normal, valid values.
  if (kind === 'duplicate' || kind === 'signed-out') return valueFor(field, 'happy-path', serial, sample);
  if (kind === 'too-long') return isNumber && field.type === 'number' ? '9'.repeat(40) : 'x'.repeat(LONG);
  if (kind === 'emoji-unicode') return isEmail ? `qa😀${serial}@example.test` : isNumber && field.type === 'number' ? undefined : 'Ünïcødé 测试 😀 مرحبا';
  // Wrong formats: only the format fields are wrong and the rest stay valid, so the format is what's tested.
  if (kind === 'wrong-format') return wrongFormatOf(field, serial) ?? valueFor(field, 'happy-path', serial, sample);
  // A normal, valid value.
  let value = 'QA test';
  if (isEmail) value = sample?.email ?? `qa+${serial}@example.test`;
  else if (field.type === 'password' || /password/.test(hint)) value = 'Qa-Test-1234!';
  else if (isNumber) value = field.min && Number(field.min) > 0 ? field.min : '1';
  else if (field.type === 'tel' || /phone|mobile/.test(hint)) value = '+15550100';
  else if (field.type === 'url' || /website|url/.test(hint)) value = 'https://example.test';
  else if (field.type === 'date') value = '2030-01-15';
  else if (/\bname\b|first|last|full/.test(hint)) value = sample ? (/first/.test(hint) ? sample.firstName : /last/.test(hint) ? sample.lastName : `${sample.firstName} ${sample.lastName}`) : 'QA Tester';
  else if (/zip|postal/.test(hint)) value = '12345';
  else if (/nic|id ?number/.test(hint)) value = '200012345678';
  else if (field.tag === 'textarea' || /message|comment|description|note/.test(hint)) value = sample?.sentence ?? 'This is a QA test message.';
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

const signInPage = /(?:^|\/)(?:log-?in|sign-?in|auth)(?:\/|$)/i;

async function distinctCreations(requests: readonly SentRequest[], origin: string, path: string): Promise<number> {
  const creations = requests.flatMap((request) => request.creation && request.creation.url() === new URL(path, origin).href ? [request.creation] : []);
  if (creations.length < 2) return 0;
  const ids = await Promise.all(creations.slice(0, 4).map(async (response): Promise<{ path?: string; id?: string }> => {
    const headers = response.headers();
    const location = headers.location && URL.canParse(headers.location, response.url()) ? new URL(headers.location, response.url()) : undefined;
    if (location?.origin === origin && location.pathname !== path) return { path: location.pathname };
    if (!/^application\/json\b/i.test(headers['content-type'] ?? '') || Number(headers['content-length'] ?? '0') > 8_192) return {};
    const body = await Promise.race([response.body().catch(() => undefined), delay(1_000, undefined, { ref: false })]);
    if (!body || body.byteLength > 8_192) return {};
    try {
      const value = JSON.parse(body.toString()) as { id?: unknown } | null;
      const id = value?.id;
      return (typeof id === 'number' && Number.isSafeInteger(id)) || (typeof id === 'string' && id.trim() && id.length <= 120) ? { id: String(id) } : {};
    } catch {
      return {};
    }
  }));
  return Math.max(new Set(ids.flatMap((key) => key.path ?? [])).size, new Set(ids.flatMap((key) => key.id ?? [])).size);
}

interface CaseRun {
  /** The case didn't apply here (e.g. no field with a format to get wrong). */
  skipped?: boolean;
  steps: QaStepResult[];
  inputs: Record<string, string>;
  evidence: string[];
  detail: string;
  destination?: string;
}

/** Run one case of one feature as a person would, step by step, and judge each step. */
async function runCase(page: Page, context: QaContext, feature: Feature, plan: QaPlan, testCase: QaCasePlan, shotPath: string, serial: number, destination?: string, numberValue?: number): Promise<CaseRun> {
  const mobile = isMobileCase(testCase.kind);
  const kind = testCase.kind === 'mobile-reach' ? 'reach' : testCase.kind === 'mobile-happy-path' ? 'happy-path' : testCase.kind;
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
  const localDoubleSubmit = kind === 'double-submit' && context.target === 'local';
  const seen = watchPage(page, localDoubleSubmit);
  const shoot = () => page.screenshot({ path: shotPath, type: 'jpeg', quality: 60 }).catch(() => undefined);
  const finish = async (label: string, status: QaStatus, detail: string): Promise<CaseRun> => {
    add('result', label, status, detail);
    await shoot();
    return { steps, inputs, evidence, detail, ...(status === 'skipped' ? { skipped: true } : {}) };
  };
  const origin = new URL(context.appUrl!).origin;
  if (kind === 'deep-link') {
    const concrete = plan.expectations.destinations.filter(directPage);
    const target = destination && directPage(destination) ? destination : concrete.length === 1 ? concrete[0] : undefined;
    if (!target) return finish('Open the destination', 'skipped', 'No single concrete destination was found for this flow.');
    await page.route('**/*', (route) => {
      const request = route.request();
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || (request.isNavigationRequest() && new URL(request.url()).origin !== origin)) return route.abort('blockedbyclient');
      return route.fallback();
    });
    const url = new URL(target, origin).href;
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch((error: Error) => error);
    if (response instanceof Error) return finish(`Open ${target}`, 'failed', explainNavigationError(response.message, url));
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
    if (seen.pageErrors.length || seen.serverErrors.length) return finish(`Open ${target}`, 'failed', seen.pageErrors[0] ?? seen.serverErrors[0]!);
    await context.scanAccessibility?.(page);
    if ((response && [401, 403].includes(response.status())) || signInPage.test(pathOf(page.url()))) return finish(`Open ${target}`, 'passed', 'A fresh visitor is asked to sign in or is denied entry.');
    if (!response?.ok() || !matches(pathOf(page.url()), target)) return finish(`Open ${target}`, 'failed', `The browser did not open ${target} directly (HTTP ${response?.status() ?? 'unknown'} at ${pathOf(page.url())}).`);
    return finish(`Open ${target}`, 'passed', 'The destination opened in a fresh browser.');
  }
  // 1. Open the page.
  const pageGate = testCase.kind === 'reach' && context.target !== 'deployed' && !Object.keys(context.headers ?? {}).length
    ? feature.gates?.find((gate) => (gate.scope === 'page' || gate.scope === 'layout' || gate.scope === 'middleware') && (gate.confidence === 'resolved' || gate.confidence === 'conventional'))
    : undefined;
  const url = new URL(plan.page!, context.appUrl).toString();
  let denied: number | undefined;
  if (pageGate) page.on('response', (reply) => {
    const request = reply.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame() && new URL(reply.url()).origin === origin && [401, 403].includes(reply.status())) denied = reply.status();
  });
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch((error: Error) => error);
  if (denied) {
    add('open', `Open ${plan.page}`, 'passed', `The page refused a fresh signed-out browser (HTTP ${denied}).`);
    return { steps, inputs, evidence, detail: 'The browser was denied entry as the code expects.' };
  }
  if (response instanceof Error || (response && response.status() >= 400)) {
    add('open', `Open ${plan.page}`, 'failed', response instanceof Error ? explainNavigationError(response.message, url) : pageStatusOf(response.status()).detail);
    stopHere([['find', `Find ${triggerName}`], ...(kind === 'reach' ? [] : later)]);
    await shoot();
    return { steps, inputs, evidence, detail: 'The page didn’t open.' };
  }
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  const landed = pathOf(page.url());
  if (context.deep && new URL(page.url()).origin !== origin) return finish('Open the app page', 'warning', 'The page opened on a different site.');
  if (landed !== plan.page && landed !== `${plan.page}/`) {
    if (pageGate && new URL(page.url()).origin === origin && (signInPage.test(landed) || landed === pageGate.onFail.redirect)) {
      add('open', `Open ${plan.page}`, 'passed', `The app sent a signed-out visitor to ${landed}.`);
      return { steps, inputs, evidence, detail: 'The browser was redirected as the code expects.' };
    }
    if (testCase.kind === 'signed-out') {
      add('open', `Open ${plan.page}`, 'passed', `It sent the browser to ${landed}: signed-out visitors can’t use this page.`);
      stopHere([['find', `Find ${triggerName}`], ...later]);
      await shoot();
      return { steps, inputs, evidence, detail: `Protected: signed-out visitors are sent to ${landed}.` };
    }
    add('open', `Open ${plan.page}`, 'warning', `It sent the browser to ${landed} — this page probably needs you to sign in.`);
    stopHere([['find', `Find ${triggerName}`], ...(kind === 'reach' ? [] : later)]);
    await shoot();
    return { steps, inputs, evidence, detail: `Sent to ${landed}: it probably needs sign-in, which QA can’t do yet.` };
  }
  add('open', `Open ${plan.page}`, seen.pageErrors.length || seen.serverErrors.length ? 'failed' : 'passed', seen.pageErrors[0] ?? seen.serverErrors[0]);
  await context.scanAccessibility?.(page);

  // 2. Find what starts the flow.
  let control = await findTrigger(page, trigger);
  if (kind === 'reach' && response?.ok() && !seen.pageErrors.length && !seen.serverErrors.length) await context.scanAccessibility?.(page, mobile ? 'phone' : undefined);
  if (mobile) {
    const problem = await mobileProblem(page, control);
    if (problem) {
      add('find', `Reach ${triggerName} on an iPhone 13`, 'failed', problem);
      await shoot();
      return { steps, inputs, evidence, detail: problem };
    }
  }
  if (!control) {
    add('find', `Find ${triggerName}`, 'warning', 'Not visible. It may show only after signing in, picking something, or opening a menu.');
    if (kind !== 'reach') stopHere(later);
    await shoot();
    return { steps, inputs, evidence, detail: `${triggerName} wasn’t visible on ${plan.page}.` };
  }
  add('find', `Find ${triggerName}`, 'passed');
  if (kind === 'reach') {
    if (pageGate && response?.ok() && new URL(page.url()).origin === origin && !seen.pageErrors.length && !seen.serverErrors.length) {
      evidence.push(`Sign-in check in ${pageGate.code.path}:${pageGate.code.highlightLine}`, `Opened ${landed} with HTTP ${response.status()} in a fresh session.`);
      return finish('Compare page access with the code', 'warning', `Protected in code but opens signed out. ${triggerName} was visible without signing in.`);
    }
    await shoot();
    return { steps, inputs, evidence, detail: `${triggerName} is on ${plan.page}.` };
  }

  // 3. Fill in the form.
  let fields: FormField[] = [];
  const formRef = { current: control.locator('xpath=ancestor::form[1]') };
  const inForm = (await formRef.current.count().catch(() => 0)) > 0;
  const rules = plan.expectations.rules;
  let boundaryNote = '';
  let specialField: FormField | undefined;
  let specialFilled = false;
  let numberInvalid = false;
  const sample = context.deep && inForm ? await generatedInputs(serial) : undefined;
  const fillForm = async (): Promise<number> => {
    const boxes = inForm ? formRef.current.locator(FIELDS) : undefined;
    let filled = 0;
    for (const field of fields) {
      const edge = testCase.kind === 'boundary' ? boundaryValueFor(field, rules) : undefined;
      if (edge && !boundaryNote) boundaryNote = edge.because;
      // The API's own description of a field (its example, allowed values, format) comes first for valid data.
      const valid = kind === 'happy-path' || kind === 'duplicate' || kind === 'signed-out' || kind === 'double-submit';
      const described = valid && field.tag !== 'select' ? specValue(field.name, context.apiFields, serial) : undefined;
      const special = field === specialField ? (numberValue === undefined ? '   ' : String(numberValue)) : undefined;
      const value = special ?? edge?.value ?? described ?? valueFor(field, kind, serial, sample);
      if (value === undefined || !boxes) continue;
      const box = boxes.nth(field.index);
      try {
        if (field.tag === 'select') {
          const options = await box.locator('option').evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value).filter(Boolean));
          if (options[0]) await box.selectOption(options[0], { timeout: 2_000 });
          inputs[field.label || field.name || `field ${field.index + 1}`] = options[0] ?? '';
        } else {
          await box.fill(value, { timeout: 2_000 });
          if (special !== undefined) {
            const actual = await box.inputValue();
            if (actual !== special && !(kind === 'whitespace-only' && !actual)) continue;
            specialFilled = true;
            if (numberValue !== undefined) {
              const invalid = await box.evaluate((input: HTMLInputElement) => !input.validity.valid);
              numberInvalid = invalid || rules.some((rule) => rule.field && [field.name, field.label].some((name) => normal(name) === normal(rule.field!)) && (
                (rule.kind === 'integer' && !Number.isInteger(numberValue)) ||
                (rule.value !== undefined && (rule.kind === 'min' && numberValue < rule.value || rule.kind === 'max' && numberValue > rule.value))
              ));
            }
          }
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
    if (kind === 'whitespace-only') {
      specialField = fields.find((field) => ['text', 'textarea', 'search'].includes(field.type) && (field.required || rules.some((rule) => rule.kind === 'required' && rule.field && normal(field.name) === normal(rule.field))));
      if (!specialField) return finish('Try a required text field', 'skipped', 'No required plain-text field could be tested.');
    }
    if (kind === 'negative-zero-decimal') {
      specialField = fields.find((field) => field.type === 'number');
      if (!specialField) return finish('Try a number field', 'skipped', 'No number input could be tested.');
    }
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
    const refreshWrite = kind === 'refresh-midway' ? await blockWrites(page) : undefined;
    const filled = await fillForm();
    if (specialField && !specialFilled) return finish('Fill in the selected field', 'skipped', 'The control did not retain the test value.');
    add('fill', fields.length ? `Fill in ${filled} of ${fields.length} field${fields.length === 1 ? '' : 's'}${testCase.kind === 'duplicate' ? ' (the same details)' : ''}` : 'Fill in the form', fields.length ? 'passed' : 'warning', fields.length ? (boundaryNote ? `Just past the limit: ${boundaryNote}.` : undefined) : 'No fields were found around the button.');
    if (kind === 'refresh-midway') {
      if (!filled) return finish('Refresh the form', 'skipped', 'No field could be filled before refreshing.');
      const beforeRefresh = mark(seen);
      const refreshed = await page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
      await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
      const returned = refreshed?.ok() && new URL(page.url()).origin === origin && matches(pathOf(page.url()), plan.page!) ? await findTrigger(page, trigger) : undefined;
      const usable = returned && await returned.locator('xpath=ancestor::form[1]').locator(FIELDS).evaluateAll((nodes) => nodes.some((node) => node.getClientRects().length && !node.matches(':disabled,[readonly]')));
      if (refreshWrite?.() || !usable || seen.pageErrors.length > beforeRefresh.page || seen.serverErrors.length > beforeRefresh.server) return finish('Refresh the form', 'failed', refreshWrite?.() ? 'Filling in or refreshing the form attempted to send data before submission.' : 'The form was unavailable after refreshing the page.');
      return finish('Refresh the form', 'passed', 'The page reloaded and the form was usable without sending data.');
    }
  }

  // 4. Press it.
  const before: WatchMark = mark(seen);
  const pageText = await page.evaluate(() => document.body.innerText.split('\n').map((line) => line.trim()).filter(Boolean)).catch(() => [] as string[]);
  const urlBefore = pathOf(page.url());
  const wanted = plan.expectations.request;
  const fault = isFault(kind) && wanted?.method && wanted.path ? await installFault(page, kind, origin, wanted.method, (path) => matches(path, wanted.path!)) : undefined;
  try {
    if (testCase.kind === 'double-submit') await control.dblclick({ timeout: 3_000 });
    else await control.click({ timeout: 3_000 });
    add('press', `${trigger.verb === 'press' ? 'Press' : 'Click'} ${triggerName}`, 'passed');
  } catch (error) {
    if (fault?.()) return finish('Recover from the simulated failure', 'failed', 'The request failed and the browser could not complete the action.');
    add('press', `${trigger.verb === 'press' ? 'Press' : 'Click'} ${triggerName}`, 'failed', `It couldn’t be pressed: ${(error as Error).message.split('\n')[0]}`);
    stopHere(later.filter(([kind]) => kind !== 'fill' && kind !== 'press'));
    await shoot();
    return { steps, inputs, evidence, detail: `${triggerName} couldn’t be pressed.` };
  }
  if (fault) {
    const crashed = () => seen.pageErrors.length > before.page;
    const recovery = await waitForRecovery(page, pageText, fault, crashed);
    if (crashed()) return finish('Recover from the simulated failure', 'failed', `The page crashed: ${seen.pageErrors[before.page]}`);
    if (!fault()) return finish('Simulate the failed request', 'skipped', `The expected ${wanted?.method} ${wanted?.path} request did not happen.`);
    add('server', 'Simulate the failed request', 'passed', `${wanted?.method} ${wanted?.path}: ${testCase.title}.`);
    const rawFailurePage = pathOf(page.url()) === wanted?.path && pathOf(page.url()) !== urlBefore;
    if (page.isClosed() || new URL(page.url()).origin !== origin || rawFailurePage) return finish('Recover from the simulated failure', 'failed', 'The browser left the app or showed the failed response directly.');
    if (recovery.busy) return finish('Recover from the simulated failure', 'failed', 'The app kept showing a loading indicator after ten seconds.');
    if (!recovery.error) return finish('Recover from the simulated failure', 'failed', 'The app showed no visible error within ten seconds.');
    return finish('Recover from the simulated failure', 'passed', 'The app showed a visible error and stopped loading.');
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
  const matching = wanted ? sent.filter((item) => (!wanted.method || item.method === wanted.method) && (!wanted.path || matches(pathOf(item.url), wanted.path))) : sent;
  const accepted = matching.some((item) => item.status !== undefined && item.status < 400);
  const edgeInput = kind === 'whitespace-only' || kind === 'negative-zero-decimal';
  const shouldRefuse = kind === 'empty' || kind === 'wrong-format' || kind === 'boundary' || kind === 'signed-out' || kind === 'whitespace-only' || numberInvalid;
  const toSignIn = signInPage.test(landedAfter) && !signInPage.test(urlBefore);
  const refusedStatus = matching.some((item) => item.status === 401 || item.status === 403);
  const unanswered = matching.filter((item) => item.status === undefined);
  let detail: string;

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
  else if (kind === 'back-after-submit') {
    if (!moved || toSignIn || new URL(page.url()).origin !== origin || wanted && !accepted) return finish('Go back to the form', 'skipped', 'The form did not complete by opening a new app page.');
    const wrote = await blockWrites(page);
    const beforeBack = mark(seen);
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
    const samePage = new URL(page.url()).origin === origin && matches(pathOf(page.url()), urlBefore);
    const found = samePage && await findTrigger(page, trigger);
    if (wrote()) return finish('Go back to the form', 'failed', 'Going back attempted to submit data again. The request was blocked.');
    if (!found || seen.pageErrors.length > beforeBack.page || seen.serverErrors.length > beforeBack.server) return finish('Go back to the form', 'failed', 'The browser could not return to the original form.');
    return finish('Go back to the form', 'passed', 'The original form returned without submitting again.');
  } else if (edgeInput) {
    if (shouldRefuse && (moved || (accepted && !feedback))) [result, detail] = ['failed', 'The app accepted the invalid value.'];
    else if (shouldRefuse && !feedback) [result, detail] = ['failed', 'The input needs a visible validation message.'];
    else if (shouldRefuse) detail = `The invalid value was refused. ${feedback}`;
    else if (feedback || wanted && !accepted) [result, detail] = ['warning', feedback ?? refusalOf(matching, unanswered.length)];
    else detail = 'The number was handled without errors.';
  } else if (testCase.kind === 'signed-out') {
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
    const created = localDoubleSubmit && wanted?.method === 'POST' && wanted.path && !wanted.path.includes('*') ? await distinctCreations(matching, origin, wanted.path) : 0;
    if (created > 1) {
      [result, detail] = ['failed', `Pressing twice created ${created} different records. The server returned HTTP 201 for each.`];
      evidence.push(detail);
    } else [result, detail] = count > 1 ? ['warning', `Pressing twice sent ${count} requests. Review whether the app creates more than one record.`] : ['passed', count ? 'Sent once.' : 'Nothing was sent, so double sending couldn’t happen here.'];
  } else if (shouldRefuse) {
    if (feedback) detail = `Refused with a message. ${feedback}`;
    else if (accepted) [result, detail] = ['failed', `It accepted ${testCase.kind === 'empty' ? 'empty' : testCase.kind === 'boundary' ? 'a value past the limit' : 'wrongly formatted'} data: the server said OK and no message was shown.${testCase.kind === 'boundary' && boundaryNote ? ` (${boundaryNote}.)` : ''}`];
    else if (!sent.length && !moved) [result, detail] = ['warning', 'Nothing happened and no message said what was wrong.'];
    else detail = 'Nothing bad was accepted.';
  } else if (kind === 'happy-path') {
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
  if (moved && !serverErrors.length && !crashes.length) await context.scanAccessibility?.(page);
  await shoot();
  return { steps, inputs, evidence: evidence.slice(0, 8), detail, ...(kind === 'happy-path' && moved && !toSignIn && result === 'passed' && new URL(page.url()).origin === origin ? { destination: landedAfter } : {}) };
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

const plansFor = (context: QaContext) => flowTargets(context.bundle.features, context.featureIds).map((feature) => ({ feature, plan: qaPlanFor(feature, { discoverPage: context.discoverPages === true, deep: context.deep === true }) }));

const canAct = (feature: Feature, plan: QaPlan): boolean => plan.cases.some((entry) => entry.acts) && !isDestructiveFlow(feature, plan.trigger);

/** Runs every traced flow in a real browser, case by case, step by step. */
export const flowsRunner: QaRunner = {
  id: 'flows',
  title: 'Flows',
  unavailable: async (context) => {
    if (!context.appUrl) return 'Give your running app’s address with --url, for example --url http://localhost:3000.';
    if (!plansFor(context).some(({ plan }) => !plan.unavailable)) return 'CodeDNA found no flows it can start by itself.';
    return undefined;
  },
  plan: async (context) => {
    const runnable = plansFor(context).filter(({ plan }) => !plan.unavailable);
    const links = runnable.filter(({ plan }) => plan.shape === 'link').length;
    const actions = context.interact ? runnable.filter(({ feature, plan }) => canAct(feature, plan)).length : 0;
    const reach = runnable.length - links - actions;
    const scope = [actions && `${actions} button or form ${actions === 1 ? 'flow' : 'flows'}`, links && `${links} ${links === 1 ? 'link' : 'links'}`, reach && `${reach} reachability ${reach === 1 ? 'check' : 'checks'}`].filter(Boolean).join(', ');
    return [{ text: `Check ${scope} on ${context.appUrl}.${actions ? ' Button and form checks may send test data. Use a test copy of your app.' : ''}`, runsProjectCode: actions > 0 }];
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
    const record = (check: QaCheck) => {
      const result = { ...check, source: 'confirmed' as const };
      checks.push(result);
      context.onCheck?.(result);
    };
    try {
      const phone = context.deep ? await phoneOptions() : undefined;
      const planned = plansFor(context);
      const discoverable = planned.flatMap(({ plan }) => !plan.unavailable && plan.page ? [plan.page] : []);
      const resolved = context.discoverPages ? await discoverFlowPages(browser, context, discoverable) : undefined;
      if (resolved) {
        for (const [template, page] of resolved) context.log(`  Found ${page} for ${template}.`);
        planned.sort((a, b) => Number(canAct(b.feature, b.plan)) - Number(canAct(a.feature, a.plan)));
      }
      for (const { feature, plan: original } of planned) {
        const template = original.page && isParameterizedPage(original.page) ? original.page : undefined;
        const page = template && resolved?.get(template);
        const plan = page ? qaPlanFor(feature, { page, deep: context.deep === true }) : original;
        if (template && !page && !plan.unavailable) {
          record({ id: `flow:${feature.id}:reach`, title: feature.title, status: 'skipped', caseKind: 'reach', featureId: feature.id, page: template, detail: `No concrete page for ${template} was found in the app’s links.` });
          continue;
        }
        if (plan.unavailable) {
          record({ id: `flow:${feature.id}:reach`, title: feature.title, status: 'skipped', caseKind: 'reach', featureId: feature.id, ...(feature.page ? { page: feature.page } : {}), detail: plan.unavailable });
          continue;
        }
        context.log(`  ${feature.title}…`);
        const destructive = isDestructiveFlow(feature, plan.trigger);
        if (context.interact && canAct(feature, plan) && !context.signal?.aborted && Date.now() <= deadline) await context.prepareFlow?.();
        let missingControl = false;
        let destination: string | undefined;
        for (const testCase of plan.cases) {
          const id = `flow:${feature.id}:${testCase.kind}`;
          const base = { id, title: `${feature.title} — ${testCase.title}`, caseKind: testCase.kind, featureId: feature.id, page: plan.page!, expected: testCase.expected };
          if (testCase.acts && !context.interact) continue;
          if (destructive && (testCase.acts || testCase.kind === 'deep-link')) {
            record({ ...base, status: 'skipped', detail: 'Skipped on purpose: it could change data in a way that can’t be undone.' });
            continue;
          }
          if (context.signal?.aborted || Date.now() > deadline) {
            record({ ...base, status: 'skipped', detail: context.signal?.aborted ? 'Skipped: the run was stopped.' : 'Skipped: the run ran out of time.' });
            continue;
          }
          if (missingControl && testCase.kind !== 'signed-out' && testCase.kind !== 'deep-link' && !isMobileCase(testCase.kind)) {
            record({ ...base, status: 'skipped', detail: 'CodeDNA couldn’t reach the control for this flow.' });
            continue;
          }
          context.onCase?.(feature.id, testCase.kind);
          const file = `${slug(feature.title)}-${feature.id.slice(-6).replace(/[^a-z0-9]/gi, '')}-${testCase.kind}`;
          const started = Date.now();
          const runVariant = async (value?: number): Promise<QaCheck> => {
            const inputCase = JSON.stringify([id, value ?? null]);
            const lookOnlySession = !testCase.acts || isFault(testCase.kind) || testCase.kind === 'refresh-midway';
            const sessionContext = lookOnlySession ? { ...context, interact: false } : context;
            return browserCheck(browser, sessionContext, {
              base,
              file: value === undefined ? file : `${file}-${String(value).replace('.', '-')}`,
              ...(phone && isMobileCase(testCase.kind) ? { browserOptions: phone } : {}),
              ...(testCase.kind === 'back-after-submit' ? { browserOptions: { serviceWorkers: 'block' } as const } : {}),
              canRetry: () => Date.now() < deadline,
              ...(testCase.acts && context.prepareFlow ? { beforeRetry: context.prepareFlow } : {}),
              run: async ({ page, number, file }) => {
                const screenshot = `${file}.jpg`;
                const outcome = await runCase(page, context, feature, plan, testCase, join(folder, screenshot), qaInputSeed(context, inputCase, number), destination, value);
                if (outcome.destination && testCase.kind === 'happy-path' && plan.shape === 'link') destination = outcome.destination;
                return {
                  ...base,
                  status: outcome.skipped ? 'skipped' : worstStatus(outcome.steps.map((step) => step.status)),
                  detail: outcome.detail,
                  steps: outcome.steps,
                  ...(Object.keys(outcome.inputs).length ? { inputs: outcome.inputs } : {}),
                  ...(outcome.evidence.length ? { evidence: outcome.evidence } : {}),
                  ...((await access(join(folder, screenshot)).then(() => true, () => false)) ? { screenshot: `${context.runId}/${screenshot}` } : {}),
                };
              },
            });
          };
          let outcome: QaCheck;
          if (testCase.kind === 'negative-zero-decimal') {
            const variants: QaCheck[] = [];
            for (const value of [-1, 0, 1.5]) {
              const attempt = !context.signal?.aborted && Date.now() <= deadline ? await runVariant(value) : { ...base, status: 'skipped' as const, detail: 'The run stopped before trying this value.' };
              variants.push({ ...attempt, detail: `${value}: ${attempt.detail}`,
                steps: attempt.steps?.map((step) => ({ ...step, label: `${value}: ${step.label}` })) ?? [],
              });
            }
            const status = worstStatus(variants.map((variant) => variant.status));
            const representative = variants.find((variant) => variant.status === status)!;
            outcome = { ...representative, status, detail: variants.map((variant) => variant.detail).join(' '), steps: variants.flatMap((variant) => variant.steps ?? []), durationMs: Date.now() - started };
          } else outcome = await runVariant();
          // Stopping closes the browser mid-case: what it saw by then is not a result.
          if (context.signal?.aborted) {
            record({ ...base, status: 'skipped', detail: 'Skipped: the run was stopped while this case was running.', durationMs: Date.now() - started });
            continue;
          }
          if (context.discoverPages && testCase.kind === 'reach') {
            missingControl = outcome.retryStatus !== 'passed' && !outcome.steps?.some((step) => step.kind === 'find' && step.status === 'passed');
          }
          record(outcome);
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
