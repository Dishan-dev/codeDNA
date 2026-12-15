import * as vscode from 'vscode';
import { isAiSuspicion, isParameterizedPage, qaCheckSummary, qaPlanFor, qaStatusOf, type Feature, type QaCasePlan, type QaCheck, type QaReport } from '@codedna/shared';
import { LocalRuns } from './api.js';
import { failurePlace, liveFlowCounts, replayFile, type PartItem } from './model.js';
import type { AppServer } from './start-app.js';
import { needsTestAccount, TestStartError } from './start-errors.js';

/**
 * The flows in VS Code's Testing panel: one test per flow, with its cases under it, a ▶ beside
 * each, results in the editor's gutter where the flow starts, and a failure's message at the line
 * where it went wrong. Runs go through the local CodeDNA page, so results come in one by one.
 */

export type Mode = 'look' | 'full';

interface LiveOptions {
  revision: string | undefined;
  app: 'auto' | 'visible';
  deep?: boolean;
}

interface LiveTarget {
  url: string;
  title: string | undefined;
  start: (token: vscode.CancellationToken, output: (line: string) => void) => Promise<vscode.TaskExecution | undefined>;
}

export interface TestingHooks {
  /** The local CodeDNA page for the app folder, started if needed. */
  page: (folder: vscode.Uri, live?: LiveOptions) => Promise<{ url: string }>;
  /** The address of the app to test, asked for if not known. */
  appUrl: (folder: vscode.Uri) => Promise<string | undefined>;
  liveTarget: (folder: vscode.Uri) => Promise<LiveTarget | undefined>;
  startApp: (folder: vscode.Uri, signal: AbortSignal, output: (line: string) => void) => Promise<AppServer | undefined>;
  confirmLook: (folder: vscode.Uri) => Promise<boolean>;
  confirmFull: (folder: vscode.Uri, url: string, title: string | undefined) => Promise<boolean>;
  progress: (folder: vscode.Uri, message?: string) => void;
  help: (error: unknown, folder: vscode.Uri | undefined) => void;
  log: vscode.OutputChannel;
}

const POLL_MS = 600;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class FlowTests implements vscode.Disposable {
  readonly controller = vscode.tests.createTestController('codedna', 'CodeDNA flows');
  private readonly profiles: Record<Mode, vscode.TestRunProfile>;
  private readonly features = new Map<string, Feature>();
  private root: vscode.Uri | undefined;
  /** Reports already shown, and runs that came from here (their report is already on screen). */
  private shown = new Set<string>();
  private running: vscode.CancellationTokenSource | undefined;

  constructor(private readonly hooks: TestingHooks) {
    this.profiles = {
      look: this.controller.createRunProfile('Look only', vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token, 'look'), true),
      full: this.controller.createRunProfile('Test for real (fills in forms)', vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token, 'full'), false),
    };
    this.controller.refreshHandler = () => vscode.commands.executeCommand('codedna.refresh');
  }

  /** The flows as tests, and the last report's results when it is new. */
  sync(parts: readonly PartItem[], root: vscode.Uri, report: QaReport | undefined): void {
    const sameApp = this.root?.toString() === root.toString();
    this.root = root;
    this.features.clear();
    const top: vscode.TestItem[] = [];
    for (const part of parts) {
      const groupId = `part:${part.title}`;
      const group = (sameApp ? this.controller.items.get(groupId) : undefined) ?? this.controller.createTestItem(groupId, part.title);
      const children: vscode.TestItem[] = [];
      for (const { feature, title } of part.flows) {
        this.features.set(feature.id, feature);
        const uri = vscode.Uri.joinPath(root, feature.entry.path);
        const existing = group.children.get(feature.id);
        const flow = existing && existing.uri?.toString() === uri.toString() ? existing : this.controller.createTestItem(feature.id, title, uri);
        flow.label = title;
        flow.range = new vscode.Range(feature.entry.highlightLine - 1, 0, feature.entry.highlightLine - 1, 0);
        const plan = qaPlanFor(feature, { discoverPage: true, deep: report?.deep === true });
        const needsPage = plan.page && isParameterizedPage(plan.page);
        flow.description = plan.unavailable ? 'Can’t test by itself' : needsPage ? 'Find its page with Test my app' : (feature.pageTitle ?? feature.page ?? '');
        flow.tags = plan.unavailable ? [new vscode.TestTag('unavailable')] : [];
        const planned = plan.cases.map((item) => this.caseItem(flow, item));
        // A deep run can add cases ahead of its report reaching disk.
        if (this.running) flow.children.forEach((item) => { if (!planned.includes(item)) planned.push(item); });
        flow.children.replace(planned);
        children.push(flow);
      }
      group.children.replace(children);
      top.push(group);
    }
    this.controller.items.replace(top);
    this.showReport(report);
  }

  private caseItem(flow: vscode.TestItem, item: QaCasePlan): vscode.TestItem {
    const id = `flow:${flow.id}:${item.kind}`;
    const test = flow.children.get(id) ?? this.controller.createTestItem(id, item.title, flow.uri);
    if (flow.range) test.range = flow.range;
    test.description = item.acts ? 'fills in / presses' : 'looks';
    return test;
  }

  clear(): void {
    this.root = undefined;
    this.controller.items.replace([]);
    this.features.clear();
  }

  /** Runs some flows (all when none are given) as if from the Testing panel. */
  runFlows(featureIds: readonly string[] | undefined, mode: Mode, live?: LiveOptions): Promise<void> {
    const include = featureIds?.map((id) => this.find(id)).filter((item): item is vscode.TestItem => !!item);
    const request = new vscode.TestRunRequest(include, undefined, this.profiles[mode]);
    const cancel = new vscode.CancellationTokenSource();
    return this.run(request, cancel.token, mode, live).finally(() => cancel.dispose());
  }

  private find(id: string): vscode.TestItem | undefined {
    let found: vscode.TestItem | undefined;
    this.controller.items.forEach((part) => (found ??= part.children.get(id)));
    return found;
  }

  /** The flows a request means: parts become their flows, cases their flow. */
  private flowsOf(request: vscode.TestRunRequest): vscode.TestItem[] {
    const flows = new Map<string, vscode.TestItem>();
    const add = (item: vscode.TestItem) => {
      if (item.id.startsWith('part:')) item.children.forEach(add);
      else if (item.id.startsWith('flow:')) {
        if (item.parent) flows.set(item.parent.id, item.parent);
      } else flows.set(item.id, item);
    };
    if (request.include) request.include.forEach(add);
    else this.controller.items.forEach(add);
    for (const item of request.exclude ?? []) flows.delete(item.id);
    return [...flows.values()];
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, mode: Mode, live?: LiveOptions): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage('Trust the workspace before CodeDNA tests your app.');
      return;
    }
    if (this.running) {
      void vscode.window.showInformationMessage('CodeDNA is already testing. Wait for it to finish, or stop it.');
      return;
    }
    const folder = this.root;
    const features = new Map(this.features);
    const flows = this.flowsOf(request);
    const run = this.controller.createTestRun(request, live?.deep ? 'CodeDNA: Deeper Flow Checks' : live?.app === 'auto' ? 'CodeDNA: Test my app' : live ? 'CodeDNA: Live Flow Checks' : mode === 'full' ? 'CodeDNA: test for real' : 'CodeDNA: look only', false);
    const output = (line: string) => run.appendOutput(`${line}\r\n`);
    const cancellation = new vscode.CancellationTokenSource();
    const abort = new AbortController();
    const releaseAbort = cancellation.token.onCancellationRequested(() => abort.abort());
    const cancelRun = () => cancellation.cancel();
    const cancelListeners = [token.onCancellationRequested(cancelRun), run.token.onCancellationRequested(cancelRun)];
    if (token.isCancellationRequested || run.token.isCancellationRequested) cancelRun();
    const pending = new Set<vscode.TestItem>();
    let devServer: vscode.TaskExecution | undefined;
    let app: AppServer | undefined;
    this.running = cancellation;
    try {
      if (!folder) throw new TestStartError('app', 'Open the folder containing your Next.js App Router app.');
      const runnable: vscode.TestItem[] = [];
      const skippedReasons = new Set<string>();
      for (const flow of flows) {
        const feature = features.get(flow.id);
        const plan = feature && qaPlanFor(feature, { discoverPage: !!live, deep: live?.deep === true });
        if (plan && !plan.unavailable) {
          if (live?.deep) for (const item of plan.cases) if (!flow.children.get(`flow:${flow.id}:${item.kind}`)) flow.children.add(this.caseItem(flow, item));
          runnable.push(flow);
          continue;
        }
        run.skipped(flow);
        run.appendOutput(`${flow.label}: skipped. ${plan?.unavailable ?? ''}\r\n`);
        if (plan?.unavailable) skippedReasons.add(plan.unavailable);
      }
      if (!runnable.length) {
        for (const reason of skippedReasons) this.hooks.log.appendLine(reason);
        throw new TestStartError('output', flows.length
          ? 'The selected flows need a page and a control that CodeDNA can test. See Output for details.'
          : 'CodeDNA found no browser flows in this app. See Output for the folder it scanned.');
      }
      if (live?.app === 'auto' && mode === 'look' && !(await this.hooks.confirmLook(folder))) return output('No run started.');
      if (cancellation.token.isCancellationRequested) return;
      if (live) this.hooks.progress(folder, 'Getting your app ready…');
      if (live?.app === 'auto') app = await this.hooks.startApp(folder, abort.signal, output);
      const target = live?.app === 'visible' ? await this.hooks.liveTarget(folder) : undefined;
      const url = live ? app?.url ?? target?.url : await this.hooks.appUrl(folder);
      if (!url || cancellation.token.isCancellationRequested) return output('No run started.');
      if (mode === 'full' && (!(await this.hooks.confirmFull(folder, url, target?.title)) || cancellation.token.isCancellationRequested)) return output('No run started.');
      const cases = new Map<string, vscode.TestItem>();
      for (const flow of runnable) {
        const feature = features.get(flow.id)!;
        const selected = new Set(qaPlanFor(feature, { discoverPage: !!live, deep: live?.deep === true }).cases.map((item) => `flow:${flow.id}:${item.kind}`));
        flow.children.forEach((item) => {
          if (!selected.has(item.id)) return;
          cases.set(item.id, item);
          pending.add(item);
          run.enqueued(item);
        });
      }
      if (target) devServer = await target.start(cancellation.token, output);
      if (cancellation.token.isCancellationRequested) return;
      const page = await this.hooks.page(folder, live);
      if (cancellation.token.isCancellationRequested) return;
      const api = new LocalRuns(page.url);
      const started = await api.start({ url, mode, featureIds: runnable.map((flow) => flow.id), ...(live ? { discoverPages: true } : {}), ...(live?.deep ? { deep: true } : {}), ...(live?.app === 'visible' ? { showBrowser: true } : {}) }, live?.app === 'auto');
      const runningFlows = new Map(runnable.map((flow) => [flow.id, flow]));
      if (started.runId) this.shown.add(started.runId);
      output(`Testing ${runnable.length} ${runnable.length === 1 ? 'flow' : 'flows'} on ${url} (${live?.app === 'visible' ? 'visible browser' : mode === 'full' ? 'for real' : 'looking only'})…`);
      let stopping: Promise<void> | undefined;
      const stopRun = () => (stopping ??= api.stop().catch((error: Error) => output(error.message)));
      const stop = cancellation.token.onCancellationRequested(() => void stopRun());
      if (cancellation.token.isCancellationRequested && started.state === 'running') void stopRun();
      let seen = 0;
      let lastLine: string | undefined;
      let current: vscode.TestItem | undefined;
      let status = started;
      try {
        for (;;) {
          if (started.runId && status.runId !== started.runId) throw new Error('Another CodeDNA run replaced this run.');
          // The log keeps only its last lines: print the ones after the last line already shown.
          const from = lastLine === undefined ? 0 : status.log.lastIndexOf(lastLine) + 1;
          for (const line of status.log.slice(from)) run.appendOutput(`${line}\r\n`);
          lastLine = status.log.at(-1) ?? lastLine;
          const now = status.current?.featureId && status.current.caseKind ? cases.get(`flow:${status.current.featureId}:${status.current.caseKind}`) : undefined;
          if (now && now !== current) {
            run.started(now);
            current = now;
          }
          for (const check of status.checks.slice(seen)) {
            const item = cases.get(check.id) ?? runningFlows.get(check.featureId ?? '');
            if (item) pending.delete(item);
            this.result(run, item, check, folder, features);
          }
          if (live && (status.checks.length !== seen || !seen)) this.hooks.progress(folder, `Testing · ${status.checks.length} ${status.checks.length === 1 ? 'check' : 'checks'} finished`);
          seen = status.checks.length;
          if (status.state !== 'running') {
            if (status.state === 'failed') throw new Error(status.error ?? 'The run stopped unexpectedly.');
            if (status.state === 'done') {
              const login = status.checks.some(needsTestAccount);
              if (login) this.hooks.help(new TestStartError('login', 'Some flows need sign-in. Open Testing to set up a test account for user journeys.'), folder);
              if (live) {
                const { found, actions, links } = liveFlowCounts(status.checks, features);
                output(`Found controls for ${found} of ${runnable.length} flows. Attempted ${actions} button or form ${actions === 1 ? 'check' : 'checks'} and ${links} link ${links === 1 ? 'check' : 'checks'}.`);
                if (!login && !found) this.hooks.help(new TestStartError('port', 'CodeDNA found none of this project’s controls at the running address.'), folder);
              }
            }
            break;
          }
          await sleep(POLL_MS);
          status = await api.status();
        }
      } finally {
        stop.dispose();
        if (status.state === 'running' && status.runId === started.runId) await stopRun();
        else await stopping;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.hooks.log.appendLine(`Test run failed: ${message}`);
      run.appendOutput(`The run failed: ${message}\r\n`);
      if (!cancellation.token.isCancellationRequested) this.hooks.help(error, folder);
    } finally {
      if (pending.size) output(`${pending.size} ${pending.size === 1 ? 'case was' : 'cases were'} not run.`);
      if (live && folder) this.hooks.progress(folder);
      for (const item of pending) run.skipped(item);
      devServer?.terminate();
      app?.stop?.();
      releaseAbort.dispose();
      for (const listener of cancelListeners) listener.dispose();
      cancellation.dispose();
      this.running = undefined;
      run.end();
    }
  }

  /** One check's result on its test item, with the failure at the line where it went wrong. */
  private result(run: vscode.TestRun, item: vscode.TestItem | undefined, check: QaCheck, root = this.root, features: ReadonlyMap<string, Feature> = this.features): void {
    if (!item) return;
    const duration = check.durationMs;
    const status = qaStatusOf(check);
    if (status === 'passed') return run.passed(item, duration);
    if (status === 'skipped') {
      run.skipped(item);
      if (check.detail) run.appendOutput(`${check.title}: skipped. ${check.detail}\r\n`, undefined, item);
      return;
    }
    const feature = check.featureId ? features.get(check.featureId) : undefined;
    const ai = isAiSuspicion(check);
    const label = ai ? 'AI suspicion' : status === 'flaky' ? 'Flaky' : status === 'warning' ? 'To look at' : undefined;
    const description = qaCheckSummary(check) ?? check.title;
    const lines = [label ? `${label} · ${description}` : description];
    if (check.expected) lines.push(`Expected: ${check.expected}`);
    const bad = check.steps?.find((step) => step.status === 'failed' || step.status === 'flaky' || step.status === 'warning');
    if (bad) {
      lines.push(bad.label);
      if (bad.reason && bad.reason !== description) lines.push(bad.reason);
      if (bad.fixHint) lines.push(bad.fixHint);
    }
    if (check.screenshot && root) lines.push(`Screenshot: ${vscode.Uri.joinPath(root, '.codedna', 'qa', check.screenshot).fsPath}`);
    let location: vscode.Location | undefined;
    if (feature && root) {
      const place = failurePlace(check, feature);
      location = new vscode.Location(vscode.Uri.joinPath(root, place.path), new vscode.Range(place.line - 1, 0, place.endLine - 1, 1000));
    }
    const evidence = [...new Set([...(check.evidence ?? []), ...(check.steps ?? []).flatMap((step) => step.evidence ?? [])])];
    if (evidence.length) run.appendOutput(`Details for ${check.title}\r\n${evidence.join('\r\n')}\r\n`, location, item);
    if (status === 'flaky' || ai) {
      // VS Code has no warning state for a test run. Keep the result amber in Problems and the sidebar.
      if (label) item.description = label;
      run.skipped(item);
      run.appendOutput(`${lines.join('\r\n')}\r\n`, location, item);
      return;
    }
    const markdown = new vscode.MarkdownString();
    for (const line of lines) {
      markdown.appendText(line);
      markdown.appendMarkdown('\n\n');
    }
    if (root && root.toString() === this.root?.toString() && replayFile(check.trace)) {
      markdown.isTrusted = { enabledCommands: ['codedna.watchReplay'] };
      markdown.appendMarkdown(`[Watch replay](command:codedna.watchReplay?${encodeURIComponent(JSON.stringify([check.trace]))})\n\n`);
    }
    const message = new vscode.TestMessage(markdown);
    if (location) message.location = location;
    run.failed(item, message, duration);
  }

  /** A report written elsewhere (a run in the terminal, or CI) shows as a finished run. */
  private showReport(report: QaReport | undefined): void {
    const key = report && `${report.runId ?? ''}|${report.createdAt}`;
    if (!report || !key || this.shown.has(key) || (report.runId && this.shown.has(report.runId))) return;
    this.shown.add(key);
    const checks = report.suites.filter((suite) => suite.runner === 'flows').flatMap((suite) => suite.checks);
    const items = checks.map((check) => [check, this.find(check.featureId ?? '')?.children.get(check.id)] as const).filter(([, item]) => !!item);
    if (!items.length) return;
    const when = new Date(report.createdAt);
    const run = this.controller.createTestRun(new vscode.TestRunRequest(), `Last CodeDNA test (${Number.isNaN(when.getTime()) ? report.createdAt : when.toLocaleString()})`, false);
    for (const [check, item] of items) this.result(run, item, check);
    run.end();
  }

  dispose(): void {
    this.running?.cancel();
    this.controller.dispose();
  }
}
