import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  isDestructiveFlow, isParameterizedPage, playwrightSpecFor, qaPlanFor, qaTargetOf,
  type Feature, type QaCasePlan, type QaCheck, type QaPlan, type QaReport, type RegressionCase, type RepoBundle,
} from '@codedna/shared';
import { matchesFlowPage } from './qa/flow-pages.js';
import { readReport, reportPath } from './qa/index.js';

const DEFAULT_APP = 'http://localhost:3000';
const SENSITIVE_ROUTE = /(?:^|\/)(?:api|admin|logout|log-out|signout|sign-out|delete|remove|reset|transfer|withdraw|pay)(?:\/|$)/i;

/** Accept site-relative UI paths, with a single-segment wildcard only in traced expectations. */
function uiPath(path: string, allowWildcard = false): boolean {
  return path.startsWith('/') && !path.startsWith('//') &&
    ![...path].some((char) => /\s/.test(char) || '#?\\%[]()'.includes(char) || (!allowWildcard && char === '*')) &&
    !path.split('/').some((segment) => segment === '.' || segment === '..' || (segment.includes('*') && segment !== '*')) &&
    !SENSITIVE_ROUTE.test(path);
}

function resolvedPage(feature: Feature, checks: readonly QaCheck[]): string | undefined {
  if (!feature.page || !isParameterizedPage(feature.page)) return feature.page;
  const template = feature.page;
  return checks.find((check) => check.caseKind === 'reach' && check.status === 'passed' && typeof check.page === 'string' && uiPath(check.page) && matchesFlowPage(template, check.page))?.page;
}

function fixmeFor(feature: Feature, plan: QaPlan, testCase: QaCasePlan): string | undefined {
  const { kind, acts } = testCase;
  if (kind === 'signed-out' || (kind === 'deep-link' && plan.expectations.needsSignIn) || (acts && (plan.expectations.needsSignIn || plan.expectations.flowKind === 'login'))) return 'Add your test account and an app-specific access assertion.';
  if (acts && (isDestructiveFlow(feature, plan.trigger) || plan.expectations.request?.method === 'DELETE' || plan.expectations.flowKind === 'checkout' || feature.effects.some((effect) => effect.kind === 'payment'))) {
    return 'Complete this case with an isolated fixture for actions that can change data or end a session.';
  }
  if (kind === 'duplicate' && plan.expectations.flowKind !== 'signup') return 'Assert whether your app rejects the second submission or keeps it idempotent.';
  if (kind === 'deep-link' && (plan.expectations.destinations.length !== 1 || !uiPath(plan.expectations.destinations[0]!))) return 'Supply one concrete destination for this flow.';
  if ((kind === 'server-error' || kind === 'server-timeout' || kind === 'offline') && !plan.expectations.request?.path) return 'Supply the request to simulate a failure on.';
  return undefined;
}

function specName(feature: Feature): string {
  const name = feature.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 55).replace(/^-+|-+$/g, '') || 'flow';
  const id = createHash('sha256').update(feature.key || feature.id).digest('hex').slice(0, 12);
  return name + '-' + id + '.spec.ts';
}

function checksByFeature(report: QaReport | undefined): Map<string, QaCheck[]> {
  const byFeature = new Map<string, QaCheck[]>();
  for (const suite of report?.suites ?? []) {
    if (suite.runner !== 'flows') continue;
    for (const check of suite.checks) {
      if (typeof check.featureId !== 'string' || check.source === 'ai') continue;
      const existing = byFeature.get(check.featureId);
      if (existing) existing.push(check);
      else byFeature.set(check.featureId, [check]);
    }
  }
  return byFeature;
}

async function outputFolder(root: string): Promise<string> {
  let folder = await realpath(root);
  for (const part of ['tests', 'codedna']) {
    folder = join(folder, part);
    await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const stats = await lstat(folder);
    if (stats.isSymbolicLink() || !stats.isDirectory() || relative(folder, await realpath(folder))) {
      throw new Error('The export needs a regular tests/codedna folder in this project.');
    }
  }
  return folder;
}

/** Use exclusive creation so concurrent exports and existing tests keep their contents. */
async function createSpec(path: string, source: string): Promise<boolean> {
  const handle = await open(path, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') return undefined;
    throw error;
  });
  if (!handle) return false;
  try {
    await handle.writeFile(source, 'utf8');
  } catch (error) {
    await handle.close();
    await unlink(path).catch(() => undefined);
    throw error;
  }
  await handle.close();
  return true;
}

export async function exportPlaywrightSpecs(root: string, bundle: RepoBundle, options: { appUrl?: string; deep?: boolean } = {}) {
  const saved = await readReport(reportPath(root));
  const report = saved?.repoId === bundle.id ? saved : undefined;
  const target = typeof report?.appUrl === 'string' ? qaTargetOf(report.appUrl) : undefined;
  const appUrl = options.appUrl ?? (target && 'kind' in target && target.kind === 'local' ? target.url : DEFAULT_APP);
  const deep = options.deep === true || report?.deep === true;
  const checks = checksByFeature(report);
  const specs = new Map<string, { text: string; fixmes: number }>();
  let omitted = 0;

  for (const feature of bundle.features) {
    if (feature.entryKind === 'route-handler' || feature.entryKind === 'server-action') continue;
    const page = resolvedPage(feature, checks.get(feature.id) ?? []);
    if (!page || !uiPath(page)) {
      omitted++;
      continue;
    }
    const traced = qaPlanFor(feature, { page, deep });
    if (traced.unavailable || !traced.trigger) {
      omitted++;
      continue;
    }
    const plan = { ...traced, expectations: { ...traced.expectations, destinations: traced.expectations.destinations.filter((path) => uiPath(path, true)) } };
    const cases: RegressionCase[] = traced.cases.map((testCase) => {
      const fixme = fixmeFor(feature, plan, testCase);
      return { testCase, ...(fixme ? { fixme } : {}) };
    });
    const name = specName(feature);
    if (!specs.has(name)) specs.set(name, { text: playwrightSpecFor({ feature, plan, cases, appUrl }), fixmes: cases.filter((item) => item.fixme).length });
  }

  let created = 0;
  let kept = 0;
  let fixmes = 0;
  if (specs.size) {
    const folder = await outputFolder(root);
    for (const [name, { text, fixmes: marked }] of specs) {
      if (await createSpec(join(folder, name), text)) {
        created++;
        fixmes += marked;
      } else kept++;
    }
  }
  return { created, kept, omitted, fixmes };
}
