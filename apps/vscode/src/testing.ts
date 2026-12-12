import * as vscode from 'vscode';
import { qaPlanFor, type Feature, type QaCheck, type QaReport } from '@codedna/shared';
import { LocalRuns } from './api.js';
import { failurePlace, type PartItem } from './model.js';

/**
 * The flows in VS Code's Testing panel: one test per flow, with its cases under it, a ▶ beside
 * each, results in the editor's gutter where the flow starts, and a failure's message at the line
 * where it went wrong. Runs go through the local CodeDNA page, so results come in one by one.
 */

export type Mode = 'look' | 'full';

interface LiveOptions {
  revision: string | undefined;
}

interface LiveTarget {
  url: string;
  start: (token: vscode.CancellationToken, output: (line: string) => void) => Promise<vscode.TaskExecution | undefined>;
}

export interface TestingHooks {
  /** The local CodeDNA page for the app folder, started if needed. */
  page: (folder: vscode.Uri, live?: LiveOptions) => Promise<{ url: string }>;
  /** The address of the app to test, asked for if not known. */
  appUrl: (folder: vscode.Uri) => Promise<string | undefined>;
  liveTarget: (folder: vscode.Uri) => Promise<LiveTarget | undefined>;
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
  private confirmedFull = false;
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
    this.root = root;
    this.features.clear();
    const top: vscode.TestItem[] = [];
    for (const part of parts) {
      const group = this.controller.createTestItem(`part:${part.title}`, part.title);
      for (const { feature } of part.flows) {
        this.features.set(feature.id, feature);
        const flow = this.controller.createTestItem(feature.id, feature.title, vscode.Uri.joinPath(root, feature.entry.path));
        flow.range = new vscode.Range(feature.entry.highlightLine - 1, 0, feature.entry.highlightLine - 1, 0);
        const plan = qaPlanFor(feature);
        flow.description = plan.unavailable ? 'can’t run by itself' : (feature.pageTitle ?? feature.page ?? '');
        if (plan.unavailable) flow.tags = [new vscode.TestTag('unavailable')];
        for (const item of plan.cases) {
          const test = this.controller.createTestItem(`flow:${feature.id}:${item.kind}`, item.title, flow.uri);
          if (flow.range) test.range = flow.range;
          test.description = item.acts ? 'fills in / presses' : 'looks';
          flow.children.add(test);
        }
        group.children.add(flow);
      }
      top.push(group);
    }
    this.controller.items.replace(top);
    this.showReport(report);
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
    if (this.running) {
      void vscode.window.showInformationMessage('CodeDNA is already testing. Wait for it to finish, or stop it.');
      return;
    }
    const folder = this.root;
    const flows = this.flowsOf(request);
    const run = this.controller.createTestRun(request, live ? 'CodeDNA: Live Flow Checks' : mode === 'full' ? 'CodeDNA: test for real' : 'CodeDNA: look only', false);
    const output = (line: string) => run.appendOutput(`${line}\r\n`);
    const cancellation = new vscode.CancellationTokenSource();
    const cancelRun = () => cancellation.cancel();
    const cancelListeners = [token.onCancellationRequested(cancelRun), run.token.onCancellationRequested(cancelRun)];
    if (token.isCancellationRequested || run.token.isCancellationRequested) cancelRun();
    const pending = new Set<vscode.TestItem>();
    let devServer: vscode.TaskExecution | undefined;
    this.running = cancellation;
    try {
      const runnable: vscode.TestItem[] = [];
      for (const flow of flows) {
        const feature = this.features.get(flow.id);
        const plan = feature && qaPlanFor(feature);
        if (plan && !plan.unavailable) {
          runnable.push(flow);
          continue;
        }
        run.skipped(flow);
        run.appendOutput(`${flow.label}: skipped. ${plan?.unavailable ?? ''}\r\n`);
      }
      if (!folder || !runnable.length) return output('CodeDNA found no runnable flows in the selected project.');
      const target = live ? await this.hooks.liveTarget(folder) : undefined;
      const url = live ? target?.url : await this.hooks.appUrl(folder);
      if (!url || cancellation.token.isCancellationRequested) return output('No run started.');
      if (mode === 'full' && (live || !this.confirmedFull)) {
        const pick = await vscode.window.showWarningMessage(
          live ? `CodeDNA will start the app in ${folder.fsPath} if needed, then click buttons and submit forms with test data at ${url}. Use a local test copy of your app.` : `“Test for real” fills in forms with test data and presses their buttons on ${url}. Deleting, paying and signing out are always skipped. Use a test copy of your app.`,
          { modal: true },
          live ? 'Run live checks' : 'Test for real',
        );
        if (!pick || cancellation.token.isCancellationRequested) return output('No run started.');
        if (!live) this.confirmedFull = true;
      }
      const cases = new Map<string, vscode.TestItem>();
      for (const flow of runnable) {
        flow.children.forEach((item) => {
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
      const started = await api.start({ url, mode, featureIds: runnable.map((flow) => flow.id), ...(live ? { showBrowser: true } : {}) });
      if (started.runId) this.shown.add(started.runId);
      output(`Testing ${runnable.length} ${runnable.length === 1 ? 'flow' : 'flows'} on ${url} (${live ? 'visible browser' : mode === 'full' ? 'for real' : 'looking only'})…`);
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
            const item = cases.get(check.id) ?? this.find(check.featureId ?? '');
            if (item) pending.delete(item);
            this.result(run, item, check);
          }
          seen = status.checks.length;
          if (status.state !== 'running') {
            if (status.state === 'failed') throw new Error(status.error ?? 'The run stopped unexpectedly.');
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
      void vscode.window.showErrorMessage(`CodeDNA couldn’t test: ${message}`);
    } finally {
      if (pending.size) output(`${pending.size} ${pending.size === 1 ? 'case was' : 'cases were'} not run.`);
      for (const item of pending) run.skipped(item);
      devServer?.terminate();
      for (const listener of cancelListeners) listener.dispose();
      cancellation.dispose();
      this.running = undefined;
      run.end();
    }
  }

  /** One check's result on its test item, with the failure at the line where it went wrong. */
  private result(run: vscode.TestRun, item: vscode.TestItem | undefined, check: QaCheck): void {
    if (!item) return;
    const duration = check.durationMs;
    if (check.status === 'passed') return run.passed(item, duration);
    if (check.status === 'skipped') {
      run.skipped(item);
      if (check.detail) run.appendOutput(`${check.title}: skipped. ${check.detail}\r\n`, undefined, item);
      return;
    }
    const feature = check.featureId ? this.features.get(check.featureId) : undefined;
    const lines = [check.status === 'warning' ? `To look at: ${check.detail ?? check.title}` : (check.detail ?? 'It failed.')];
    if (check.expected) lines.push(`Expected: ${check.expected}`);
    const bad = check.steps?.find((step) => step.status === 'failed' || step.status === 'warning');
    if (bad) lines.push(`At: ${bad.label}${bad.detail ? `, ${bad.detail}` : ''}`);
    for (const line of check.evidence ?? []) lines.push(line);
    if (check.screenshot && this.root) lines.push(`Screenshot: ${vscode.Uri.joinPath(this.root, '.codedna', 'qa', check.screenshot).fsPath}`);
    const message = new vscode.TestMessage(lines.join('\n'));
    if (feature && this.root) {
      const place = failurePlace(check, feature);
      message.location = new vscode.Location(vscode.Uri.joinPath(this.root, place.path), new vscode.Range(place.line - 1, 0, place.endLine - 1, 1000));
    }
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
