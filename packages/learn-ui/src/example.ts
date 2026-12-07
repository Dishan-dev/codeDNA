import type { Feature, Step } from '@codedna/shared';
import { branchAt, conditionText, type Choices } from './story.js';

/** One line of example data shown beside a story step: what the data looks like right here. */
export interface ExampleLine {
  label: string;
  value: string;
}

const PERSON = 'Maya';
const MAX_FIELDS = 6;

/** Field names the feature works with, read from its code: form fields, schema keys, request bodies. */
export function exampleFields(feature: Pick<Feature, 'steps' | 'rules' | 'entry'>): string[] {
  const names: string[] = [];
  const add = (name: string | undefined) => {
    if (!name || names.includes(name) || names.length >= MAX_FIELDS) return;
    if (/^(?:id|key|type|className|style|onClick|onChange|action|method|href|src|children|_previous)$/.test(name)) return;
    names.push(name);
  };
  for (const rule of feature.rules ?? []) add(rule.field);
  const texts = [feature.entry.excerpt ?? '', ...feature.steps.map((step) => step.code.excerpt ?? '')];
  for (const text of texts) {
    for (const match of text.matchAll(/formData\.get\(\s*['"]([\w-]+)['"]\s*\)/g)) add(match[1]);
    for (const match of text.matchAll(/<(?:input|textarea|select)\b[^>]*?\bname=["']([\w-]+)["']/g)) add(match[1]);
    for (const match of text.matchAll(/\b(?:parsed\.data|body|data|values|input)\.([a-zA-Z]\w*)\b/g)) add(match[1]);
    for (const match of text.matchAll(/const\s*\{\s*([\w\s,]+)\}\s*=\s*(?:await\s+)?(?:request|req)\.json\(\)/g)) match[1]!.split(',').forEach((name) => add(name.trim()));
  }
  return names;
}

/** A friendly made-up value for a field, by its name. Never a real person's data. */
export function exampleValue(name: string): string {
  const key = name.toLowerCase();
  if (/e-?mail/.test(key)) return 'maya@example.com';
  if (/password|secret/.test(key)) return '••••••••';
  if (/^(?:first|full)?_?name$|username|author/.test(key)) return PERSON;
  if (/qty|quantity|count|amount$/.test(key)) return '2';
  if (/price|total|cost/.test(key)) return '12.99';
  if (/coupon|promo|discount|code/.test(key)) return 'SNACK10';
  if (/phone|mobile/.test(key)) return '+1 555 0100';
  if (/search|query|^q$|term/.test(key)) return 'chocolate';
  if (/id$/.test(key)) return `${key.replace(/id$/, '').slice(0, 3) || 'x'}_42`;
  if (/title|subject/.test(key)) return 'My first order';
  if (/message|comment|body|note|description|text/.test(key)) return 'Hi! Love the snacks.';
  if (/date|day/.test(key)) return '2030-01-15';
  if (/url|link|website/.test(key)) return 'https://example.com';
  return 'example';
}

const object = (fields: readonly string[], extra: Record<string, string> = {}) => {
  const entries = [...Object.entries(extra), ...fields.filter((name) => !(name in extra)).map((name) => [name, exampleValue(name)] as const)];
  if (!entries.length) return '{}';
  return `{ ${entries.map(([name, value]) => `${name}: ${/^-?\d+(?:\.\d+)?$/.test(value) ? value : `"${value}"`}`).join(', ')} }`;
};
const filled = (path: string) => path.replace(/\$\{[^}]*\}|\$\{…\}|\[[^\]]+\]/g, '101');

/**
 * What example data looks like at one step of the story: what Maya types, what travels to the
 * server, which way a check goes, what the database row holds. Deterministic, from the code alone.
 */
export function exampleFor(feature: Feature, step: Step, choices: Choices): ExampleLine[] {
  const fields = exampleFields(feature);
  const effects = feature.effects.filter((effect) => effect.stepId === step.id);
  const lines: ExampleLine[] = [];
  const persona = (text: string) => text.replace(/^You\b/, PERSON).replace(/\byou\b/g, PERSON);
  switch (step.stage) {
    case 'click':
      lines.push({ label: 'Example', value: persona(step.title) });
      break;
    case 'form':
      lines.push({ label: 'Example', value: persona(step.title) });
      if (fields.length) lines.push({ label: `${PERSON} typed`, value: object(fields) });
      break;
    case 'request': {
      const api = feature.effects.find((effect) => effect.kind === 'api-call');
      const call = api ? /^(?:API\s+)?(GET|POST|PUT|PATCH|DELETE)\s+(\S+)/i.exec(api.label) : null;
      lines.push({ label: 'Travels to the server', value: call ? `${call[1]!.toUpperCase()} ${filled(call[2]!)}` : 'POST (the form’s data, sent by the framework)' });
      if (fields.length) lines.push({ label: 'With', value: object(fields) });
      break;
    }
    case 'check': {
      const branch = branchAt(feature, step.id);
      if (branch) {
        const outcome = branch.outcomes.find((item) => item.id === choices[branch.id]) ?? branch.outcomes[0];
        lines.push({ label: 'For this example', value: `${conditionText(branch)} → ${outcome?.label ?? 'yes'}` });
      } else if (step.concepts.includes('validation')) lines.push({ label: 'For this example', value: fields.length ? `${object(fields)} passes the check` : 'The data passes the check' });
      else if (step.concepts.includes('authentication')) lines.push({ label: 'For this example', value: `${PERSON} is signed in (session found)` });
      break;
    }
    case 'database':
      for (const effect of effects) {
        const thing = effect.label.replace(/^(?:writes|reads|deletes|updates)\s+/i, '') || 'row';
        if (effect.kind === 'db-write') lines.push({ label: 'Saved', value: `${thing} ${object(fields, { id: '101' })}` });
        else lines.push({ label: 'Found', value: /session/i.test(thing) ? `session { userId: "user_7", name: "${PERSON}" }` : `${thing} ${object(fields.slice(0, 3), { id: '101' })}` });
      }
      if (!effects.length) lines.push({ label: 'In the database', value: `a row like ${object(fields.slice(0, 3), { id: '101' })}` });
      break;
    case 'external':
      if (effects.some((effect) => effect.kind === 'email')) lines.push({ label: 'Sent', value: `an email to maya@example.com` });
      else if (effects.some((effect) => effect.kind === 'payment')) lines.push({ label: 'Asked', value: 'Stripe to charge $12.99 (a test payment)' });
      else lines.push({ label: 'Another service gets', value: object(fields.slice(0, 3)) });
      break;
    case 'response':
      lines.push({ label: 'Answer', value: effects.some((effect) => effect.kind === 'revalidate') ? 'the page’s data is marked as stale, so the next visit shows the new order' : /error/i.test(step.code.excerpt ?? '') ? '{ error: "Please check your order." }' : '{ ok: true }' });
      break;
    case 'screen': {
      const target = effects.find((effect) => effect.kind === 'redirect' || effect.kind === 'navigation');
      lines.push({ label: `${PERSON} sees`, value: target ? filled(target.label.replace(/^(?:redirects to|navigates to|opens)\s+/i, '')) : persona(step.title) });
      break;
    }
    default:
      if (fields.length && (step.stage === 'server' || step.stage === 'logic')) lines.push({ label: 'Working with', value: object(fields) });
  }
  return lines;
}
