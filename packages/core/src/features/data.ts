import ts from 'typescript';
import type { Confidence, DataItem, DataSource, Feature, Step, StepData } from '@codedna/shared';
import type { ParsedFile } from '../snapshot/parse.js';

/**
 * What data travels with each step: form fields, URL params, request body keys, server-function
 * arguments and the columns a database call writes. Read from the code at each step's line; when a
 * value is built while the app runs (a spread, a variable passed whole), the list ends with `…`,
 * "and more CodeDNA couldn't follow", instead of guessing.
 */

const MORE = '…';
const IGNORED = /^(?:key|type|className|style|onClick|onChange|onSubmit|action|method|href|src|children|_previous)$/;
const lineAt = (source: ts.SourceFile, position: number) => source.getLineAndCharacterOfPosition(position).line + 1;

function item(name: string, from: DataSource, confidence: Confidence = 'conventional'): DataItem {
  return { name, from, confidence };
}
function uniqueItems(items: DataItem[]): DataItem[] {
  const seen = new Set<string>();
  const kept = items.filter((entry) => {
    const key = `${entry.from}:${entry.name}`;
    if (seen.has(key) || (entry.name !== MORE && IGNORED.test(entry.name))) return false;
    seen.add(key);
    return true;
  });
  // "…" goes last, once.
  return [...kept.filter((entry) => entry.name !== MORE), ...kept.filter((entry) => entry.name === MORE).slice(0, 1)];
}

/** Every node of a kind that starts on a line. */
function nodesOnLine<T extends ts.Node>(source: ts.SourceFile, line: number, test: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node) => {
    const start = lineAt(source, node.getStart(source));
    const end = lineAt(source, node.getEnd());
    if (end < line || start > line) return;
    if (start === line && test(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Keys of an object literal; a spread or computed key adds `…`. */
function objectKeys(node: ts.Expression | undefined, from: DataSource): DataItem[] {
  if (!node) return [];
  const value = ts.isParenthesizedExpression(node) ? node.expression : node;
  if (ts.isObjectLiteralExpression(value))
    return value.properties.map((property) => {
      if ((ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property) || ts.isMethodDeclaration(property)) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) return item(property.name.text, from);
      return item(MORE, from, 'gap');
    });
  if (ts.isCallExpression(value) && /JSON\.stringify$/.test(value.expression.getText())) return objectKeys(value.arguments[0], from);
  // A variable passed whole: its name says what it is, but not what's inside.
  if (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) return [item(MORE, from, 'gap')];
  return [];
}

/**
 * What a call hands over: `addNote({ title, body })` → title, body; `save(note)` → note (a name
 * only, so `heuristic`); anything built while the app runs → `…`. Plain literals carry no name.
 */
export function argumentData(call: ts.CallExpression): DataItem[] {
  const items: DataItem[] = [];
  for (const argument of call.arguments) {
    let value: ts.Expression = argument;
    while (ts.isParenthesizedExpression(value) || ts.isAsExpression(value) || ts.isNonNullExpression(value)) value = value.expression;
    if (ts.isObjectLiteralExpression(value)) items.push(...objectKeys(value, 'args'));
    else if (ts.isIdentifier(value)) items.push(item(value.text, 'args', 'heuristic'));
    else if (ts.isPropertyAccessExpression(value)) items.push(item(value.name.text, 'args', 'heuristic'));
    else if (!ts.isLiteralExpression(value) && value.kind !== ts.SyntaxKind.TrueKeyword && value.kind !== ts.SyntaxKind.FalseKeyword && value.kind !== ts.SyntaxKind.NullKeyword) items.push(item(MORE, 'args', 'gap'));
  }
  return uniqueItems(items);
}

/** `name="email"` on inputs inside the form an entry sits in, plus `formData.get('email')` in the flow. */
function formFields(feature: Feature, files: ReadonlyMap<string, ParsedFile>): DataItem[] {
  const names: DataItem[] = (feature.rules ?? []).flatMap((rule) => (rule.field ? [item(rule.field, 'form')] : []));
  const file = files.get(feature.entry.path);
  if (file && (feature.entryKind === 'form-action' || feature.steps[0]?.stage === 'form')) {
    const line = feature.entry.highlightLine;
    let form: ts.JsxElement | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file.source) === 'form' && lineAt(file.source, node.getStart(file.source)) <= line && lineAt(file.source, node.getEnd()) >= line) form = node;
      ts.forEachChild(node, visit);
    };
    visit(file.source);
    const collect = (node: ts.Node) => {
      if (ts.isJsxAttribute(node) && node.name.getText(file.source) === 'name' && node.initializer && ts.isStringLiteral(node.initializer)) names.push(item(node.initializer.text, 'form'));
      ts.forEachChild(node, collect);
    };
    if (form) collect(form);
  }
  for (const step of feature.steps) for (const match of (step.code.excerpt ?? '').matchAll(/formData\.get\(\s*['"]([\w-]+)['"]\s*\)/g)) names.push(item(match[1]!, 'form'));
  return uniqueItems(names);
}

/** fetch(url, { body: JSON.stringify({ a, b }) }) or axios.post(url, { a, b }): the body keys, plus ?query params. */
function requestData(step: Step, file: ParsedFile): DataItem[] {
  const calls = nodesOnLine(file.source, step.code.highlightLine, ts.isCallExpression);
  for (const call of calls) {
    const callee = call.expression.getText(file.source);
    const items: DataItem[] = [];
    const url = call.arguments[0];
    if (url && ts.isTemplateExpression(url)) for (const match of url.getText(file.source).matchAll(/[?&]([\w-]+)=/g)) items.push(item(match[1]!, 'url'));
    if (/(?:^|\.)fetch$/.test(callee)) {
      const init = call.arguments[1];
      if (init && ts.isObjectLiteralExpression(init))
        for (const property of init.properties) if (ts.isPropertyAssignment(property) && property.name.getText(file.source) === 'body') items.push(...objectKeys(property.initializer, 'body'));
      return uniqueItems(items);
    }
    if (/(?:^|\.)(?:post|put|patch)$/.test(callee)) return uniqueItems([...items, ...objectKeys(call.arguments[1], 'body')]);
  }
  return [];
}

/** The server side: a server function's arguments, or what a route handler reads from the request. */
function serverData(step: Step, file: ParsedFile, form: DataItem[]): DataItem[] {
  let fn: ts.FunctionLikeDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (fn) return;
    if ((ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)) && lineAt(file.source, node.getStart(file.source)) <= step.code.highlightLine && lineAt(file.source, node.getEnd()) >= step.code.highlightLine && node.body) {
      // The innermost function that starts at or before the step.
      let inner: ts.FunctionLikeDeclaration = node;
      const deeper = (child: ts.Node) => {
        if ((ts.isFunctionDeclaration(child) || ts.isArrowFunction(child) || ts.isFunctionExpression(child)) && lineAt(file.source, child.getStart(file.source)) === step.code.highlightLine) inner = child;
        else ts.forEachChild(child, deeper);
      };
      ts.forEachChild(node, deeper);
      fn = inner;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file.source);
  if (!fn?.body) return [];
  const items: DataItem[] = [];
  const route = /(?:^|\/)route\.[jt]sx?$/.test(file.path);
  if (!route)
    for (const parameter of fn.parameters) {
      const type = parameter.type?.getText(file.source) ?? '';
      if (/FormData/.test(type) || /^formData$/i.test(parameter.name.getText(file.source))) items.push(...(form.length ? form : [item(MORE, 'form', 'gap')]));
      else if (ts.isObjectBindingPattern(parameter.name)) for (const element of parameter.name.elements) items.push(item(element.name.getText(file.source), 'args'));
      else items.push(item(parameter.name.getText(file.source), 'args', 'heuristic'));
    }
  const body = fn.body;
  const read = (node: ts.Node) => {
    // const { a, b } = await req.json()
    if (ts.isVariableDeclaration(node) && node.initializer && /\.json\(\s*\)/.test(node.initializer.getText(file.source))) {
      if (ts.isObjectBindingPattern(node.name)) for (const element of node.name.elements) items.push(item(element.name.getText(file.source), 'body'));
      else items.push(item(MORE, 'body', 'gap'));
    }
    if (ts.isCallExpression(node) && /searchParams\.get$/.test(node.expression.getText(file.source)) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) items.push(item(node.arguments[0].text, 'url'));
    if (ts.isPropertyAccessExpression(node) && /^(?:\(?await )?(?:context\.)?params\)?$/.test(node.expression.getText(file.source))) items.push(item(node.name.text, 'url'));
    ts.forEachChild(node, read);
  };
  read(body);
  // ({ params }) in a route handler: the [id] segments of its path.
  for (const parameter of fn.parameters)
    if (ts.isObjectBindingPattern(parameter.name))
      for (const element of parameter.name.elements) {
        if (element.name.getText(file.source) !== 'params') continue;
        for (const segment of file.path.matchAll(/\[(?:\.{3})?([\w-]+)\]/g)) items.push(item(segment[1]!, 'url'));
      }
  return uniqueItems(items);
}

/** prisma.order.create({ data: { a, b } }) or supabase.from('orders').insert({ a, b }): the columns it writes. */
function databaseData(step: Step, file: ParsedFile): { in: DataItem[]; out: DataItem[] } {
  for (const call of nodesOnLine(file.source, step.code.highlightLine, ts.isCallExpression)) {
    const callee = call.expression.getText(file.source);
    const prisma = /^(?:\w+\.)?(\w+)\.(create|update|upsert|createMany|updateMany|delete|deleteMany|findUnique|findFirst|findMany)$/.exec(callee);
    const supabase = /\.from\(\s*['"]([\w-]+)['"]\s*\)\s*\.(insert|update|upsert|delete|select)$/.exec(callee);
    const model = prisma?.[1] ?? supabase?.[1];
    if (!model) continue;
    const writes = /create|update|upsert|insert/i.test(prisma?.[2] ?? supabase?.[2] ?? '');
    let columns: DataItem[] = [];
    if (prisma) {
      const options = call.arguments[0];
      if (options && ts.isObjectLiteralExpression(options))
        for (const property of options.properties) if (ts.isPropertyAssignment(property) && /^(?:data|create|update)$/.test(property.name.getText(file.source))) columns.push(...objectKeys(property.initializer, 'db'));
    } else columns = objectKeys(call.arguments[0], 'db');
    return { in: writes ? uniqueItems(columns) : [], out: writes ? [] : [item(model, 'db')] };
  }
  return { in: [], out: [] };
}

/** `/rooms/[id]` → id, from 'url'. */
const routeParams = (page: string | undefined) => [...(page ?? '').matchAll(/\[(?:\.{3})?([\w-]+)\]/g)].map((match) => item(match[1]!, 'url'));

/** Fill in `step.data` for every step CodeDNA can read data from. */
export function attachData(features: readonly Feature[], files: readonly ParsedFile[]): Feature[] {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return features.map((feature) => {
    const form = formFields(feature, byPath);
    const params = routeParams(feature.page);
    let changed = false;
    const steps = feature.steps.map((step, index) => {
      const file = byPath.get(step.code.path);
      let data: StepData | undefined;
      if (index === 0) data = { in: params, out: form };
      else if (file && step.stage === 'request') data = { in: [], out: requestData(step, file) };
      else if (file && step.stage === 'server') data = { in: serverData(step, file, form), out: [] };
      else if (file && step.stage === 'database') data = databaseData(step, file);
      if (!data || (!data.in.length && !data.out.length)) return step;
      changed = true;
      return { ...step, data };
    });
    // A server action sends the form it was given.
    const withForm = steps.map((step) => (step.stage === 'request' && !step.data && form.length && (feature.entryKind === 'form-action' || feature.entryKind === 'event-handler') ? ((changed = true), { ...step, data: { in: [], out: form } }) : step));
    return changed ? { ...feature, steps: withForm } : feature;
  });
}
