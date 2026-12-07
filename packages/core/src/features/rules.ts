import ts from 'typescript';
import type { ValidationRule, ValidationRuleKind } from '@codedna/shared';
import { unwrap } from '../graph/resolve.js';
import { codeRef } from '../snapshot/parse.js';

const MAX_RULES = 40;
const short = (text: string, max = 90) => {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const numberOf = (node: ts.Expression | undefined): number | undefined => {
  const value = node && unwrap(node);
  if (!value) return undefined;
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(value.operand)) return -Number(value.operand.text);
  return undefined;
};

/** The calls of a chain, outermost last: `z.string().min(2).email()` → [string, min, email]. */
function chainOf(expression: ts.Expression): { name: string; args: readonly ts.Expression[] }[] {
  const calls: { name: string; args: readonly ts.Expression[] }[] = [];
  let current: ts.Expression = unwrap(expression);
  while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    calls.unshift({ name: current.expression.name.text, args: current.arguments });
    current = unwrap(current.expression.expression);
  }
  return calls;
}

/** Rules one zod field chain makes, e.g. `z.string().min(2).max(40)`. */
function fieldRules(chain: { name: string; args: readonly ts.Expression[] }[]): { kind: ValidationRuleKind; value?: number }[] {
  const base = chain[0]?.name;
  const isString = base === 'string' || chain.some((call) => call.name === 'email' || call.name === 'url');
  const rules: { kind: ValidationRuleKind; value?: number }[] = [];
  let optional = false;
  for (const call of chain) {
    const value = numberOf(call.args[0]);
    switch (call.name) {
      case 'min':
        if (value !== undefined) rules.push({ kind: isString ? 'min-length' : 'min', value });
        break;
      case 'max':
        if (value !== undefined) rules.push({ kind: isString ? 'max-length' : 'max', value });
        break;
      case 'length':
        if (value !== undefined) rules.push({ kind: 'min-length', value }, { kind: 'max-length', value });
        break;
      case 'nonempty':
        rules.push({ kind: 'min-length', value: 1 });
        break;
      case 'positive':
        rules.push({ kind: 'min', value: 1 });
        break;
      case 'nonnegative':
        rules.push({ kind: 'min', value: 0 });
        break;
      case 'gte':
        if (value !== undefined) rules.push({ kind: 'min', value });
        break;
      case 'lte':
        if (value !== undefined) rules.push({ kind: 'max', value });
        break;
      case 'int':
        rules.push({ kind: 'integer' });
        break;
      case 'email':
        rules.push({ kind: 'email' });
        break;
      case 'url':
        rules.push({ kind: 'url' });
        break;
      case 'regex':
        rules.push({ kind: 'pattern' });
        break;
      case 'optional':
      case 'nullable':
      case 'nullish':
      case 'default':
        optional = true;
        break;
    }
  }
  if (!optional && base && ['string', 'number', 'boolean', 'date', 'enum', 'coerce'].includes(base)) rules.unshift({ kind: 'required' });
  return rules;
}

/** The object literal a schema is built from: `z.object({...})`, also through `.strict()` and friends. */
function objectShape(expression: ts.Expression): ts.ObjectLiteralExpression | undefined {
  let current: ts.Expression = unwrap(expression);
  for (let hops = 0; hops < 8 && ts.isCallExpression(current); hops++) {
    const callee = current.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'object') {
      const shape = current.arguments[0] && unwrap(current.arguments[0]);
      return shape && ts.isObjectLiteralExpression(shape) ? shape : undefined;
    }
    if (!ts.isPropertyAccessExpression(callee)) return undefined;
    current = unwrap(callee.expression);
  }
  return undefined;
}

/**
 * The rules a zod schema declares, read from its declaration: `const OrderSchema = z.object({
 * quantity: z.coerce.number().min(1) })` gives quantity: required, min 1. Never runs the code.
 */
export function schemaRules(declaration: ts.Declaration): ValidationRule[] {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return [];
  const shape = objectShape(declaration.initializer);
  if (!shape) return [];
  const source = declaration.getSourceFile();
  const rules: ValidationRule[] = [];
  for (const property of shape.properties) {
    if (!ts.isPropertyAssignment(property) || rules.length >= MAX_RULES) continue;
    const field = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : undefined;
    if (!field) continue;
    // z.coerce.number().min(1) reads as [number, min]: `coerce` is a property on the way, not a call.
    const chain = chainOf(property.initializer);
    if (!chain.length) continue;
    const ref = codeRef(source, property, { context: 0, maxLines: 3 });
    for (const rule of fieldRules(chain)) rules.push({ field, ...rule, source: short(property.getText(source)), code: ref });
  }
  return rules;
}

const LENGTH = /^([\w.]+?)(?:\.trim\(\))?\.length\s*(<=|<|>=|>)\s*(\d+)$/;
const NUMBER = /^(?:Number\()?([\w.]+?)\)?\s*(<=|<|>=|>)\s*(-?\d+)$/;
const EMPTY = /^!\s*([\w.]+?)(?:\.trim\(\))?$/;

/**
 * Rules an `if` makes about one value: `if (password.length < 8)` → min length 8 on password,
 * `if (!email)` → email is required. Conditions about sign-in are left out.
 */
export function conditionRules(condition: string, code: ValidationRule['code']): ValidationRule[] {
  const text = condition.replace(/^if\s*\(|\)\s*$/g, '').trim();
  const parts = text.split(/\s*\|\|\s*/);
  const rules: ValidationRule[] = [];
  const fieldName = (path: string) => path.split('.').pop()!;
  for (const part of parts) {
    const length = LENGTH.exec(part);
    if (length) {
      const [, path, op, raw] = length;
      const limit = Number(raw);
      // A failing check stops the flow, so `length < 8` means "at least 8" and `length > 40` means "at most 40".
      if (op === '<') rules.push({ field: fieldName(path!), kind: 'min-length', value: limit, source: short(text), code });
      else if (op === '<=') rules.push({ field: fieldName(path!), kind: 'min-length', value: limit + 1, source: short(text), code });
      else if (op === '>') rules.push({ field: fieldName(path!), kind: 'max-length', value: limit, source: short(text), code });
      else rules.push({ field: fieldName(path!), kind: 'max-length', value: limit - 1, source: short(text), code });
      continue;
    }
    const empty = EMPTY.exec(part);
    if (empty && !/session|token|user|auth|signed|logged|success|ok$/i.test(empty[1]!)) {
      rules.push({ field: fieldName(empty[1]!), kind: 'required', source: short(text), code });
      continue;
    }
    const number = NUMBER.exec(part);
    if (number && !/length|status|count$/i.test(number[1]!)) {
      const [, path, op, raw] = number;
      const limit = Number(raw);
      if (op === '<') rules.push({ field: fieldName(path!), kind: 'min', value: limit, source: short(text), code });
      else if (op === '<=') rules.push({ field: fieldName(path!), kind: 'min', value: limit + 1, source: short(text), code });
      else if (op === '>') rules.push({ field: fieldName(path!), kind: 'max', value: limit, source: short(text), code });
      else rules.push({ field: fieldName(path!), kind: 'max', value: limit - 1, source: short(text), code });
    }
  }
  return rules;
}

/** One list without repeats: the same field, kind and limit counts once. */
export function uniqueRules(rules: readonly ValidationRule[]): ValidationRule[] {
  const seen = new Set<string>();
  return rules.filter((rule) => {
    const key = `${rule.field ?? ''}|${rule.kind}|${rule.value ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_RULES);
}
