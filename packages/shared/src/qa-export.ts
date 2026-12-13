import type { Feature } from './analysis.js';
import type { QaCaseKind, QaCheck } from './qa.js';
import { featureStepFor, type QaPlan } from './qa-plan.js';

export interface PlaywrightExportInput {
  feature: Pick<Feature, 'title' | 'steps'>;
  plan: QaPlan;
  caseKind: QaCaseKind;
  caseTitle: string;
  expected: string;
  /** The run's result, so the test types exactly what CodeDNA typed. */
  check?: Pick<QaCheck, 'inputs'>;
  /** The app's address; defaults to http://localhost:3000. */
  appUrl?: string;
}

/** A single-quoted JS string literal for any text: line breaks of every kind are escaped, so it can't end early. */
export const quoteTestString = (text: string) =>
  `'${text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')}'`;
export const testComment = (text: string) => text.replace(/\s+/g, ' ').replace(/\*\//g, '* /').trim();
/** "/orders/*" → a RegExp source that matches "/orders/42". */
export const testPathPattern = (path: string) => path.replace(/[.+?^${}()|[\]\\/]/g, '\\$&').replace(/\*/g, '[^/]+');

const quote = quoteTestString;
const comment = testComment;
const urlPattern = testPathPattern;

export function testTriggerFor(trigger: NonNullable<QaPlan['trigger']>): string {
  const label = trigger.label.replace(/…$/, '');
  return `page.getByRole(${quote(trigger.role)}, { name: ${quote(label)}${trigger.label.endsWith('…') ? '' : ', exact: true'} }).first()`;
}

/** A value the report shortened ("xxxx… (5000 characters)") back into code that makes it. */
function valueCode(value: string): string {
  const long = /^(.)\1*… \((\d+) characters\)$/.exec(value);
  return long ? `${quote(long[1]!)}.repeat(${long[2]})` : quote(value);
}

/** Values to type when the case hasn't run yet: sensible test data by the field's name. */
function plannedInputs(plan: QaPlan, kind: QaCaseKind): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const rule of plan.expectations.rules) {
    if (!rule.field || rule.field in inputs) continue;
    if (kind === 'empty') inputs[rule.field] = '';
    else if (kind === 'boundary' && rule.value !== undefined && (rule.kind === 'min' || rule.kind === 'max')) inputs[rule.field] = String(rule.kind === 'min' ? rule.value - 1 : rule.value + 1);
    else if (kind === 'boundary' && rule.value !== undefined && rule.kind === 'min-length') inputs[rule.field] = 'x'.repeat(Math.max(0, rule.value - 1));
    else if (kind === 'boundary' && rule.value !== undefined && rule.kind === 'max-length') inputs[rule.field] = `${'x'.repeat(rule.value + 1).slice(0, 20)}… (${rule.value + 1} characters)`;
    else if (kind === 'wrong-format' && rule.kind === 'email') inputs[rule.field] = 'not-an-email';
    else if (rule.kind === 'email') inputs[rule.field] = 'qa+1@example.test';
    else if (rule.kind === 'min' || rule.kind === 'max' || rule.kind === 'integer') inputs[rule.field] = String(rule.kind === 'min' && rule.value !== undefined ? rule.value : 1);
    else inputs[rule.field] = 'QA test';
  }
  return inputs;
}

/**
 * One case as a Playwright test the learner can paste into their project. It does what CodeDNA's
 * run did, in the same order, and asserts what the code says should happen. Pure, so the page and
 * tests agree.
 */
export function playwrightTestFor({ feature, plan, caseKind, caseTitle, expected, check, appUrl }: PlaywrightExportInput): string {
  const base = (appUrl ?? 'http://localhost:3000').replace(/\/$/, '');
  const trigger = plan.trigger;
  const name = `${feature.title} — ${caseTitle}`;
  const traced = featureStepFor(feature, caseKind === 'reach' ? 'find' : 'result');
  const request = plan.expectations.request;
  const inputs = check?.inputs ?? (plan.shape === 'form' ? plannedInputs(plan, caseKind) : {});
  const lines: string[] = [
    "import { test, expect } from '@playwright/test';",
    '',
    `// Made by CodeDNA from “${comment(name)}”.`,
    `// What should happen: ${comment(expected)}`,
    ...(traced ? [`// The code: ${comment(traced.code.path)}:${traced.code.highlightLine}`] : []),
    `test(${quote(name)}, async ({ page }) => {`,
    '  const crashes: string[] = [];',
    "  page.on('pageerror', (error) => crashes.push(error.message));",
  ];
  const watchRequests = !!request?.path || caseKind === 'double-submit';
  if (watchRequests) {
    const match = request?.path ? `new RegExp(${quote(`${urlPattern(request.path)}/?$`)}).test(new URL(response.url()).pathname)` : "response.request().method() !== 'GET'";
    const method = request?.method ? ` && response.request().method() === ${quote(request.method)}` : '';
    lines.push('  let sent = 0;', '  let accepted = 0;', "  page.on('response', (response) => {", `    if (!(${match}${method})) return;`, '    sent++;', '    if (response.status() < 400) accepted++;', '  });');
  }
  lines.push('', `  await page.goto(${quote(`${base}${plan.page ?? '/'}`)});`);
  if (!trigger) {
    lines.push('  // CodeDNA couldn’t tell which button starts this flow; add the steps here.', '});', '');
    return lines.join('\n');
  }
  lines.push(`  const trigger = ${testTriggerFor(trigger)};`, '  await expect(trigger).toBeVisible();');
  if (caseKind === 'reach') {
    lines.push('});', '');
    return lines.join('\n');
  }

  const fill = (indent: string) => {
    const entries = Object.entries(inputs);
    if (!entries.length && plan.shape === 'form') lines.push(`${indent}// Fill in the form's fields here.`);
    for (const [field, value] of entries) {
      const box = `page.getByLabel(${quote(field)}).or(page.getByPlaceholder(${quote(field)})).or(page.locator(${quote(`[name="${field.replace(/"/g, '')}"]`)})).first()`;
      lines.push(`${indent}await ${box}.fill(${valueCode(value)});`);
    }
  };
  const press = (indent: string, twice = false) => lines.push(`${indent}await trigger.${twice ? 'dblclick' : 'click'}();`, `${indent}await page.waitForLoadState('networkidle');`);
  const message = "page.getByRole('alert').or(page.locator('input:invalid, textarea:invalid, select:invalid, [aria-invalid=\"true\"]')).first()";

  if (caseKind === 'duplicate') {
    lines.push('', '  // First time: it should work.');
    fill('  ');
    press('  ');
    lines.push('', '  // Second time, the same details.', `  await page.goto(${quote(`${base}${plan.page ?? '/'}`)});`);
    fill('  ');
    press('  ');
    lines.push(`  await expect(${message}).toBeVisible();`);
  } else {
    lines.push('');
    fill('  ');
    press('  ', caseKind === 'double-submit');
  }

  lines.push('', '  expect(crashes).toEqual([]);');
  switch (caseKind) {
    case 'happy-path': {
      if (watchRequests) lines.push('  expect(accepted).toBeGreaterThan(0);');
      const to = plan.expectations.destinations[0];
      if (to) lines.push(`  await expect(page).toHaveURL(new RegExp(${quote(`${urlPattern(to)}/?$`)}));`);
      break;
    }
    case 'empty':
    case 'wrong-format':
    case 'boundary':
      lines.push(`  await expect(${message}).toBeVisible();`);
      if (watchRequests) lines.push('  expect(accepted).toBe(0);');
      break;
    case 'double-submit':
      lines.push('  expect(sent).toBeLessThanOrEqual(1);');
      break;
    case 'signed-out':
      lines.push("  // Not signed in: it should send you to sign in or refuse.", `  const refused = /log-?in|sign-?in|auth/i.test(new URL(page.url()).pathname) || (await ${message}.isVisible());`, '  expect(refused).toBe(true);');
      if (watchRequests) lines.push('  expect(accepted).toBe(0);');
      break;
    default:
      if (watchRequests) lines.push('  // The server should answer without an error.');
  }
  lines.push('});', '');
  return lines.join('\n');
}
