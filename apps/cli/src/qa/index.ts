import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { QA_REPORT_VERSION, isAiSuspicion, normalizeQaCheck, normalizeQaSuite, qaStatusOf, qaTotals, qaVerdict, validateQaReport, worstStatus, type QaCheck, type QaReport, type QaStatus, type QaSuite, type RepoBundle } from '@codedna/shared';
import { checkAccessibility } from './accessibility.js';
import { checkReachable } from './browser.js';
import { prepareTestData, readQaConfig, seedForRun } from './config.js';
import { exploreRunner } from './explore-runner.js';
import { flowsRunner } from './flows-runner.js';
import { journeysRunner } from './journeys-runner.js';
import { testsRunner } from './tests-runner.js';
import type { QaContext, QaRunner } from './types.js';
import { walkRunner } from './walk-runner.js';

export { checkOwnership, isLocalUrl } from './browser.js';
export type { QaContext, QaRunner } from './types.js';

/** Every checker `codedna qa` knows. Add a runner here to add a kind of check. */
export const RUNNERS: readonly QaRunner[] = [testsRunner, walkRunner, journeysRunner, flowsRunner, exploreRunner];

/** A run id that sorts by time, e.g. run-20261107-153012. */
export const newRunId = (date = new Date()) => `run-${date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;

/**
 * Screenshot folders of the last few runs are kept; older ones are removed, except folders the
 * current report still points at (a one-flow run keeps the others' screenshots). Only CodeDNA's own folders.
 */
export async function pruneRuns(root: string, keep = 5, report?: QaReport): Promise<void> {
  const folder = join(root, '.codedna', 'qa');
  const used = new Set(report?.suites.flatMap((suite) => suite.checks.flatMap((check) => [check.trace, check.screenshot, ...(check.steps ?? []).map((step) => step.screenshot)].map((artifact) => artifact?.split('/')[0]))) ?? []);
  const runs = (await readdir(folder).catch(() => [] as string[])).filter((name) => /^run-\d{8}-\d{6}$/.test(name)).sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - keep))) if (!used.has(name)) await rm(join(folder, name), { recursive: true, force: true });
}

/**
 * A run of only some features, folded into the last report: their flow checks are replaced and
 * every other result is kept, so testing one flow doesn't wipe the rest.
 */
export function mergeFlowReport(previous: QaReport | undefined, next: QaReport, featureIds?: readonly string[]): QaReport {
  if (!previous || !featureIds?.length || previous.repoId !== next.repoId) return next;
  const fresh = next.suites.find((suite) => suite.runner === 'flows');
  if (!fresh) return next;
  const old = previous.suites.find((suite) => suite.runner === 'flows');
  const kept: QaCheck[] = (old?.checks ?? []).filter((check) => !check.featureId || !featureIds.includes(check.featureId));
  const checks = [...kept, ...fresh.checks];
  const flows: QaSuite = { ...fresh, checks, status: worstStatus(checks.map((check) => qaStatusOf(check, fresh.runner))) };
  return mergeSuites(previous, next, flows);
}

/**
 * A journeys run folded into the last report: those journeys' results are replaced (all of them
 * when no ids are given) and every other suite is kept, so journeys and flows live side by side.
 */
export function mergeJourneyReport(previous: QaReport | undefined, next: QaReport, journeyIds?: readonly string[]): QaReport {
  const fresh = next.suites.find((suite) => suite.runner === 'journeys');
  if (!previous || previous.repoId !== next.repoId || !fresh) return next;
  const old = previous.suites.find((suite) => suite.runner === 'journeys');
  const kept: QaCheck[] = journeyIds?.length ? (old?.checks ?? []).filter((check) => !check.journeyId || !journeyIds.includes(check.journeyId)) : [];
  const checks = [...kept, ...fresh.checks];
  const journeys: QaSuite = { ...fresh, checks, status: worstStatus(checks.map((check) => qaStatusOf(check, fresh.runner))) };
  return mergeSuites(previous, next, journeys);
}

function mergeSuites(previous: QaReport, next: QaReport, updated: QaSuite): QaReport {
  const suites = [updated, ...next.suites.filter((suite) => suite.runner !== updated.runner)];
  const replaced = new Set(suites.map((suite) => suite.runner));
  return { ...next, ...(next.deep || previous.deep ? { deep: true } : {}), suites: [...suites, ...previous.suites.filter((suite) => !replaced.has(suite.runner))] };
}

/** Where a project's last report is kept: inside the project, next to its code, never uploaded. */
export const reportPath = (root: string) => join(root, '.codedna', 'qa-report.json');

export async function readReport(path: string): Promise<QaReport | undefined> {
  try {
    const result = validateQaReport(JSON.parse(await readFile(path, 'utf8')));
    return 'report' in result ? result.report : undefined;
  } catch {
    return undefined;
  }
}

export interface QaRunOptions {
  runners: readonly QaRunner[];
  context: QaContext;
  version: string;
  /** Asked once, after the plan is shown. Returning false stops before anything runs. */
  confirm: (question: string) => Promise<boolean>;
  /** The one-sentence question, e.g. what a full run sends where. */
  question?: string;
  /** The terminal plan can ask for permission to run local shell hooks. */
  allowHooks?: boolean;
  /** Checks the app answers before any browser starts (tests pass their own). */
  reach?: (url: string, headers?: Record<string, string>) => Promise<true | string>;
}

/** Runners that open the app in a browser, and so need it to be answering. */
const BROWSER_RUNNERS = new Set(['walk', 'journeys', 'flows', 'explore']);

export type QaOutcome = { kind: 'done'; report: QaReport } | { kind: 'declined' } | { kind: 'nothing'; reasons: string[] };

/** Plan, ask, run: nothing runs until the learner has seen the plan and said yes. */
export async function runQa({ runners, context: given, version, confirm, question = 'Go ahead?', reach = checkReachable, allowHooks = false }: QaRunOptions): Promise<QaOutcome> {
  const config = await readQaConfig(given.root);
  const runSeed = config.runSeed ?? given.runSeed ?? seedForRun(given.runId);
  const clock = config.clock ?? given.clock ?? new Date();
  const context = { ...given, runSeed, clock, ...(config.explore ? { explore: config.explore } : {}) };
  const prepare = allowHooks && context.interact && context.target === 'local' && (config.reset || config.seed)
    ? () => prepareTestData(config, context)
    : undefined;
  const accessibility: QaCheck[] = [];
  const scanned = new Set<string>();
  let scanDuration = 0;
  const runContext: QaContext = {
    ...context,
    ...(prepare ? { prepareFlow: prepare, resetBeforeRetry: !!config.reset } : {}),
    ...(context.deep && context.appUrl ? { scanAccessibility: async (page, viewport) => {
      const location = new URL(page.url());
      const key = JSON.stringify([location.pathname, viewport]);
      if (location.origin !== new URL(context.appUrl!).origin || scanned.has(key) || context.signal?.aborted) return;
      scanned.add(key);
      const started = Date.now();
      accessibility.push(...await checkAccessibility(page, location.pathname, viewport));
      scanDuration += Date.now() - started;
    } } : {}),
  };
  const ready: QaRunner[] = [];
  const skipped: QaSuite[] = [];
  const reasons: string[] = [];
  for (const runner of runners) {
    const reason = await runner.unavailable(context);
    if (reason) {
      reasons.push(`${runner.title}: ${reason}`);
      skipped.push({ runner: runner.id, title: runner.title, status: 'skipped', note: reason, checks: [], startedAt: new Date().toISOString(), durationMs: 0 });
    } else ready.push(runner);
  }
  if (!ready.length) return { kind: 'nothing', reasons };

  context.log('CodeDNA will:');
  let runsCode = false;
  if (runContext.scanAccessibility && ready.some((runner) => ['walk', 'flows', 'journeys'].includes(runner.id))) context.log('  • Check visited pages for serious and critical accessibility violations.');
  if (prepare) context.log('  • Run the seed and reset commands configured in codedna.config.json when preparing test data.');
  for (const runner of ready)
    for (const action of await runner.plan(context)) {
      runsCode ||= !!action.runsProjectCode;
      context.log(`  • ${action.text}${action.runsProjectCode ? '  ⚠ runs your project’s code' : ''}`);
    }
  for (const reason of reasons) context.log(`  (skipped) ${reason}`);
  // Looking only (pages opened, nothing sent, none of the project's code run) needs no yes.
  if (!context.interact && !runsCode) context.log('Looking only: nothing is sent and none of your code runs.');
  else if (!(await confirm(question))) return { kind: 'declined' };

  const suites: QaSuite[] = [];
  if (prepare && !context.signal?.aborted) {
    context.log('Preparing local test data…');
    await prepare();
  }
  // One quick look before any browser starts: if nothing answers, every browser check would fail
  // the same confusing way, so say why once, plainly.
  const unreachable = context.appUrl && ready.some((runner) => BROWSER_RUNNERS.has(runner.id)) ? await reach(context.appUrl, context.headers) : true;
  for (const runner of ready) {
    context.log('');
    context.log(`${runner.title}…`);
    const now = new Date().toISOString();
    if (context.signal?.aborted) {
      suites.push({ runner: runner.id, title: runner.title, status: 'skipped', note: 'The run was stopped before this started.', checks: [], startedAt: now, durationMs: 0 });
      continue;
    }
    if (unreachable !== true && BROWSER_RUNNERS.has(runner.id)) {
      context.log(`  ${unreachable}`);
      suites.push({ runner: runner.id, title: runner.title, status: 'failed', note: context.appUrl ?? '', checks: [{ id: `${runner.id}:reach-app`, title: 'The app answers', status: 'failed', detail: unreachable }], startedAt: now, durationMs: 0 });
      continue;
    }
    try {
      const onCheck = runContext.onCheck;
      suites.push(await runner.run(onCheck ? { ...runContext, onCheck: (check) => onCheck(normalizeQaCheck(check, runner.id)) } : runContext));
    } catch (error) {
      suites.push({ runner: runner.id, title: runner.title, status: 'failed', note: (error as Error).message, checks: [{ id: `${runner.id}:error`, title: `${runner.title} couldn’t run`, status: 'failed', detail: (error as Error).message }], startedAt: new Date().toISOString(), durationMs: 0 });
    }
  }
  if (runContext.scanAccessibility && ready.some((runner) => ['walk', 'flows', 'journeys'].includes(runner.id))) {
    const warnings = accessibility.filter((check) => check.status === 'warning').length;
    context.log(`  Accessibility: ${warnings} serious or critical ${warnings === 1 ? 'finding' : 'findings'} across ${scanned.size} ${scanned.size === 1 ? 'page' : 'pages'}.`);
    suites.push({
      runner: 'accessibility', title: 'Accessibility', checks: accessibility,
      status: worstStatus(accessibility.map((check) => check.status)), startedAt: suites[0]?.startedAt ?? new Date().toISOString(), durationMs: scanDuration,
      ...(accessibility.length ? {} : { note: 'No app pages were available to scan.' }),
    });
  }
  const report: QaReport = {
    version: QA_REPORT_VERSION,
    repoId: context.bundle.id,
    repoName: context.bundle.name,
    ...(context.appUrl ? { appUrl: context.appUrl, mode: context.interact ? ('full' as const) : ('look' as const) } : {}),
    runId: context.runId,
    ...(context.deep ? { deep: true } : {}),
    runSeed,
    clock: clock.toISOString(),
    createdAt: new Date().toISOString(),
    tool: { name: 'codedna', version },
    suites: [...suites, ...skipped].map(normalizeQaSuite),
  };
  return { kind: 'done', report };
}

export async function saveReport(report: QaReport, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  // Reports are for this machine: keep the default folder out of the project's git history.
  if (path === reportPath(dirname(dirname(path)))) await writeFile(join(dirname(path), '.gitignore'), '*\n', 'utf8');
}

/** The report in a few lines for the terminal. */
export function formatReport(report: QaReport, bundle: RepoBundle): string {
  const totals = qaTotals(report);
  const titles = new Map(bundle.features.map((feature) => [feature.id, feature.title]));
  const lines = [`QA results for ${report.repoName}: ${totals.passed} passed · ${totals.failed} failed · ${totals.flaky} flaky · ${totals.warning} to look at · ${totals.skipped} skipped`];
  // Every check skipped is not a pass: say so first, before any "all passed" line could suggest it.
  if (qaVerdict(totals) === 'nothing-ran') lines.push('Nothing was actually checked: every check was skipped. The reasons are below.');
  for (const suite of report.suites) {
    lines.push('');
    lines.push(`${suite.title}${suite.note ? ` (${suite.note})` : ''}`);
    const shown = suite.checks.filter((check) => ['failed', 'flaky', 'warning'].includes(qaStatusOf(check, suite.runner)));
    const passed = suite.checks.filter((check) => check.status === 'passed');
    const skipped = suite.checks.filter((check) => check.status === 'skipped');
    if (!suite.checks.length) lines.push(`  ${suite.status === 'skipped' ? 'Skipped.' : 'Nothing to check.'}`);
    else if (!shown.length && passed.length) lines.push(passed.length === 1 ? `  ✓ ${passed[0]!.title}` : `  All ${passed.length} checks that ran passed.`);
    else if (!shown.length) lines.push(`  None of its ${skipped.length} checks ran.`);
    if (skipped.length) {
      // The commonest reason, so a skip is never silent: "ran out of time", "could change data"…
      const reasons = new Map<string, number>();
      for (const check of skipped) reasons.set(check.detail ?? 'No reason given.', (reasons.get(check.detail ?? 'No reason given.') ?? 0) + 1);
      const [reason, count] = [...reasons].sort((a, b) => b[1] - a[1])[0]!;
      lines.push(`  – ${skipped.length} not run${skipped.length === count ? '' : `, mostly`}: ${reason}`);
    }
    for (const check of shown.slice(0, 20)) {
      const feature = check.featureId ? titles.get(check.featureId) : undefined;
      const status = qaStatusOf(check, suite.runner);
      const label = isAiSuspicion(check, suite.runner) ? 'AI suspicion' : status === 'flaky' ? 'Flaky' : undefined;
      lines.push(`  ${status === 'failed' ? '✗' : '!'} ${label ? `${label} · ` : ''}${check.title}${feature && !check.title.includes(feature) ? ` — ${feature}` : ''}`);
      const step = check.steps?.find((item) => item.reason);
      if (status === 'failed' && step?.reason) lines.push(`      ${step.reason} ${step.fixHint ?? ''}`.trimEnd());
      else if (check.detail) lines.push(`      ${check.detail}`);
    }
    if (shown.length > 20) lines.push(`  …and ${shown.length - 20} more in the report.`);
  }
  return lines.join('\n');
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim().slice(0, 160);

/**
 * The report as Markdown, for a CI job summary or a pull-request comment: what broke first, with
 * the step it broke at, then what to look at, with everything that passed folded away.
 */
export function formatMarkdown(report: QaReport, bundle: RepoBundle, runUrl?: string): string {
  const totals = qaTotals(report);
  const verdict = qaVerdict(totals);
  const titles = new Map(bundle.features.map((feature) => [feature.id, feature.title]));
  const checks = report.suites.flatMap((suite) => suite.checks.map((check) => ({ suite, check })));
  const where = report.appUrl ? ` on ${report.appUrl}${report.mode === 'look' ? ' (looked only, sent nothing)' : ''}` : '';
  const icon = { failed: '❌', warning: '⚠️', passed: '✅', 'nothing-ran': '⏭️' }[verdict];
  const lines = [
    `## ${icon} CodeDNA QA — ${report.repoName}`,
    '',
    `**${totals.failed} broke** · ${totals.flaky} flaky · ${totals.warning} to look at · ${totals.passed} passed · ${totals.skipped} skipped${where}.`,
    ...(verdict === 'nothing-ran' ? ['', '**Nothing was actually checked**: every check was skipped, so this run proves nothing. See *Not run* below.'] : []),
  ];
  const table = (status: Exclude<QaStatus, 'passed'>, heading: string) => {
    const rows = checks.filter(({ check, suite }) => qaStatusOf(check, suite.runner) === status);
    if (!rows.length) return;
    lines.push('', `### ${heading}`, '', '| What | Step | What happened |', '| --- | --- | --- |');
    for (const { suite, check } of rows.slice(0, 30)) {
      const step = status === 'skipped' ? undefined : check.steps?.find((item) => item.status === status);
      const feature = check.featureId ? titles.get(check.featureId) : undefined;
      const what = feature && !check.title.includes(feature) ? `${check.title} — ${feature}` : check.title;
      const label = isAiSuspicion(check, suite.runner) ? 'AI suspicion' : step?.label ?? suite.title;
      const detail = step?.reason ? `${step.reason} ${step.fixHint ?? ''}` : step?.detail ?? check.detail ?? '';
      lines.push(`| ${cell(what)}${check.page ? ` <br><sub>${cell(check.page)}</sub>` : ''} | ${cell(label)} | ${cell(detail)} |`);
    }
    if (rows.length > 30) lines.push('', `…and ${rows.length - 30} more in the report.`);
  };
  table('failed', 'Broke');
  table('flaky', 'Flaky');
  table('warning', 'To look at');
  table('skipped', 'Not run');
  const passed = checks.filter(({ check }) => check.status === 'passed');
  if (passed.length) {
    lines.push('', `<details><summary>Passed (${passed.length})</summary>`, '');
    for (const { check } of passed.slice(0, 100)) lines.push(`- ${cell(check.title)}`);
    lines.push('', '</details>');
  }
  lines.push('', `Each flow step by step, with screenshots: download the **codedna-qa** artifact${runUrl ? ` from [this run](${runUrl})` : ''} and load \`qa-report.json\` on the QA flows page of this repo in CodeDNA.`);
  return `${lines.join('\n')}\n`;
}
