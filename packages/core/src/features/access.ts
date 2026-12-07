import ts from 'typescript';
import type { Branch, Confidence, Feature, Gate, PageRoute } from '@codedna/shared';
import { codeRef, type ParsedFile } from '../snapshot/parse.js';

/**
 * Who can do what: the permission checks on the way through each flow. Read from the code only:
 * the middleware and its matcher, sign-in checks in layouts and pages around a flow, role and
 * owner checks inside it, and a "the database may check too" gate wherever it saves data.
 */

/** Calls that ask who is signed in, across NextAuth, Clerk, Supabase, Lucia and home-made helpers. */
const AUTH_CALL = /\b(?:auth|getServerSession|currentUser|getAuth|getSession|getUser|getCurrentUser|validateRequest|getToken)\s*\(/;
/** A check on who is signed in: `!session`, `!user`, `session === null`, `!userId`. */
const SIGNED_IN = /(?:^|[!(\s|&])\s*!\s*(?:\w+\.)*(?:session|user|currentUser|userId|token)\b(?!\s*\.\s*(?:role|id)\b)|\b(?:session|user|userId)\s*(?:===?|==)\s*(?:null|undefined)\b/i;
const ROLE = /\b(?:role|roles|isAdmin|hasRole|permissions?|isStaff|isModerator)\b/;
const OWNER = /\b(?:isOwner|ownerId|authorId|createdBy|owner)\b|\.userId\s*(?:!==?|===?)|(?:!==?|===?)\s*[\w.]+\.userId\b/;

/** The role a condition names: `role === 'admin'` → admin; `isAdmin` → admin. */
function roleIn(condition: string): string | undefined {
  const literal = /['"`]([\w-]{2,30})['"`]/.exec(condition)?.[1];
  if (literal) return literal.toLowerCase();
  const is = /\bis([A-Z]\w+)\b/.exec(condition)?.[1];
  return is ? is.toLowerCase() : undefined;
}

/** What kind of permission a condition checks, if any. */
export function classifyCondition(condition: string): { kind: 'signed-in' | 'role' | 'owner'; role?: string } | undefined {
  if (ROLE.test(condition)) {
    const role = roleIn(condition);
    return role ? { kind: 'role', role } : { kind: 'role' };
  }
  if (OWNER.test(condition)) return { kind: 'owner' };
  if (SIGNED_IN.test(condition)) return { kind: 'signed-in' };
  return undefined;
}

const conditionText = (branch: Branch) => branch.condition.replace(/^if \((.*)\)$/s, '$1').trim();

/** Where a failed check goes: a redirect under that outcome, or a 401/403 answer. */
function failOf(feature: Feature, branch: Branch): Gate['onFail'] {
  for (const outcome of branch.outcomes) {
    const under = feature.steps.filter((step) => step.when?.some((item) => item.branchId === branch.id && item.outcomeId === outcome.id));
    for (const step of under) {
      const to = /^Sends you to (\S+)/.exec(step.title)?.[1];
      if (to) return { redirect: to };
      const status = /status\s*:\s*(40[13])\b/.exec(step.code.excerpt ?? '')?.[1];
      if (status) return { status: Number(status) };
    }
  }
  return {};
}

/** Gates inside the flow itself, from the conditions CodeDNA traced. */
function flowGates(feature: Feature): Gate[] {
  const gates: Gate[] = [];
  for (const branch of feature.branches) {
    const condition = conditionText(branch);
    const kind = classifyCondition(condition);
    if (!kind) continue;
    const step = feature.steps.find((item) => item.id === branch.stepId);
    if (!step) continue;
    const onFail = failOf(feature, branch);
    // A sign-in check deep inside a helper that only hands back null isn't a gate the person meets.
    if (kind.kind === 'signed-in' && !onFail.redirect && !onFail.status && step.depth > 2) continue;
    // `if (!user)` only counts as a sign-in check when the tracer saw it ask who is signed in, not
    // when `user` is a record just read from the database.
    if (kind.kind === 'signed-in' && !step.concepts.includes('authentication')) continue;
    gates.push({ ...kind, scope: 'flow', condition, code: step.code, stepId: step.id, onFail, confidence: kind.kind === 'signed-in' ? 'conventional' : 'heuristic' });
  }
  return gates;
}

/** The first string a call is given: `redirect('/login')`, `new URL('/login', req.url)`. */
function firstString(node: ts.Node): string | undefined {
  let found: string | undefined;
  const visit = (child: ts.Node) => {
    if (found) return;
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child)) {
      if (child.text.startsWith('/')) found = child.text;
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** A redirect, notFound() or 401/403 inside a block: what a failed check does. */
function failIn(node: ts.Node): Gate['onFail'] | undefined {
  let result: Gate['onFail'] | undefined;
  const visit = (child: ts.Node) => {
    if (result) return;
    if (ts.isCallExpression(child)) {
      const name = child.expression.getText();
      if (/(?:^|\.)redirect$/.test(name)) {
        const to = firstString(child);
        result = to ? { redirect: to } : {};
        return;
      }
      if (/(?:^|\.)(?:notFound|forbidden|unauthorized)$/.test(name)) {
        result = { status: /unauthorized/.test(name) ? 401 : /forbidden/.test(name) ? 403 : 404 };
        return;
      }
    }
    const status = /status\s*:\s*(40[13])\b/.exec(ts.isObjectLiteralExpression(child) ? child.getText() : '')?.[1];
    if (status) {
      result = { status: Number(status) };
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return result;
}

/** Checks in a page or layout file that stop people before the page shows: `if (!session) redirect('/login')`. */
function fileGates(file: ParsedFile, scope: 'page' | 'layout' | 'middleware'): Gate[] {
  const text = file.source.text;
  const asksWho = AUTH_CALL.test(text) || /cookies\(\)|\.cookies\.get\(/.test(text);
  const gates: Gate[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIfStatement(node)) {
      const condition = node.expression.getText(file.source);
      const kind = classifyCondition(condition);
      const onFail = failIn(node.thenStatement);
      if (kind && onFail && (kind.kind !== 'signed-in' || asksWho)) {
        gates.push({ ...kind, scope, condition, code: codeRef(file.source, node, { context: 1, maxLines: 6 }), onFail, confidence: 'conventional' });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file.source);
  return gates;
}

/** `/dashboard/:path*` → a RegExp, as Next.js matches middleware paths. Unreadable patterns match nothing. */
export function matcherPattern(pattern: string): RegExp | undefined {
  const path = pattern
    .replace(/\/:\w+\*/g, '(?:/.*)?')
    .replace(/:\w+\+/g, '.+')
    .replace(/:\w+\?/g, '[^/]*')
    .replace(/:\w+/g, '[^/]+');
  try {
    return new RegExp(`^${path}$`);
  } catch {
    return undefined;
  }
}

const strings = (node: ts.Expression | undefined): string[] | undefined => {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((element) => (ts.isStringLiteral(element) || ts.isNoSubstitutionTemplateLiteral(element) ? [element.text] : []));
  return undefined;
};

interface MiddlewareRule {
  gate: Gate;
  /** The paths it covers; absent means every path. */
  patterns?: RegExp[];
}

/** The middleware's sign-in and role checks, and the paths its matcher covers. */
function middlewareRules(files: readonly ParsedFile[]): MiddlewareRule[] {
  const file = files.find((item) => /^(?:src\/)?middleware\.[jt]s$/.test(item.path));
  if (!file) return [];
  const text = file.source.text;
  let matcher: string[] | undefined;
  let protectedPaths: string[] | undefined;
  let anchor: ts.Node = file.source;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'config' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const property of node.initializer.properties)
        if (ts.isPropertyAssignment(property) && property.name.getText(file.source) === 'matcher') matcher = strings(property.initializer);
    }
    // Clerk: createRouteMatcher(['/dashboard(.*)']) names the protected paths.
    if (ts.isCallExpression(node) && node.expression.getText(file.source) === 'createRouteMatcher') {
      protectedPaths = [...(protectedPaths ?? []), ...(strings(node.arguments[0]) ?? [])];
      anchor = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(file.source);

  const covered = (protectedPaths ?? matcher)?.map(matcherPattern).filter((item): item is RegExp => !!item);
  const rules: MiddlewareRule[] = [];
  const add = (gate: Gate) => rules.push({ gate, ...(covered ? { patterns: covered } : {}) });

  // Library middleware that signs people in on every path it covers.
  const library = /from\s+['"]next-auth\/middleware['"]|\bwithAuth\s*\(|\bclerkMiddleware\s*\(|\bauthMiddleware\s*\(|export\s+(?:default|const\s+middleware\s*=)\s*auth\b/.exec(text);
  const protects = /\.protect\s*\(/.test(text) || /from\s+['"]next-auth\/middleware['"]|\bwithAuth\s*\(|\bauthMiddleware\s*\(|export\s+(?:default|const\s+middleware\s*=)\s*auth\b/.test(text);
  const ifGates = fileGates(file, 'middleware');
  if (library && protects && !ifGates.some((gate) => gate.kind === 'signed-in')) {
    const redirect = /signIn\s*:\s*['"](\/[^'"]*)['"]/.exec(text)?.[1];
    add({ kind: 'signed-in', scope: 'middleware', code: codeRef(file.source, anchor === file.source ? file.source.statements[0] ?? file.source : anchor, { context: 1, maxLines: 6 }), onFail: redirect ? { redirect } : {}, confidence: 'conventional' });
  }
  for (const gate of ifGates) add(gate);
  return rules;
}

/** A sample path for a route, so patterns can be tested: `/rooms/[id]` → `/rooms/x`. */
const samplePath = (route: string) => route.replace(/\[\[?\.{3}[^\]]+\]\]?/g, 'x/y').replace(/\[[^\]]+\]/g, 'x');

/** The database may also decide who can do this, and CodeDNA can't see that from the code. */
function databaseGate(feature: Feature): Gate | undefined {
  const write = feature.effects.find((effect) => effect.kind === 'db-write');
  const step = write && feature.steps.find((item) => item.id === write.stepId);
  if (!step) return undefined;
  return { kind: 'database', scope: 'database', code: step.code, stepId: step.id, onFail: {}, confidence: 'gap' satisfies Confidence };
}

/**
 * Attach every gate a flow passes: middleware first, then layouts (outermost first), the page,
 * the checks inside the flow, and the database's own rules last.
 */
export function attachGates(features: readonly Feature[], files: readonly ParsedFile[], routes: readonly PageRoute[]): Feature[] {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const middleware = middlewareRules(files);
  const cache = new Map<string, Gate[]>();
  const gatesOfFile = (path: string, scope: 'page' | 'layout') => {
    const key = `${scope}:${path}`;
    if (!cache.has(key)) {
      const file = byPath.get(path);
      cache.set(key, file ? fileGates(file, scope) : []);
    }
    return cache.get(key)!;
  };
  return features.map((feature) => {
    const gates: Gate[] = [];
    const path = feature.page ? samplePath(feature.page) : undefined;
    if (path) for (const rule of middleware) if (!rule.patterns || rule.patterns.some((pattern) => pattern.test(path))) gates.push(rule.gate);
    const page = feature.page ? routes.find((route) => route.kind === 'page' && route.route === feature.page) : undefined;
    if (page) {
      for (const layout of page.layouts ?? []) gates.push(...gatesOfFile(layout, 'layout'));
      // A page's own check covers flows on it, unless the flow starts in that very check.
      gates.push(...gatesOfFile(page.file, 'page'));
    }
    const inside = flowGates(feature);
    // The same check read twice (the page is also a step of the flow) is shown once, as the flow's.
    const seen = new Set(inside.map((gate) => `${gate.code.path}:${gate.code.highlightLine}`));
    const outer = gates.filter((gate) => !seen.has(`${gate.code.path}:${gate.code.highlightLine}`));
    const database = databaseGate(feature);
    const all = [...outer, ...inside, ...(database ? [database] : [])];
    return all.length ? { ...feature, gates: all } : feature;
  });
}

/** For tests and the UI: does a flow need sign-in (or more) to reach? */
export const isProtected = (feature: Pick<Feature, 'gates'>) => (feature.gates ?? []).some((gate) => gate.kind !== 'database');

