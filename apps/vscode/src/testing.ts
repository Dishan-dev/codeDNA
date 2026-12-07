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

export interface TestingHooks {
  /** The local CodeDNA page for the app folder, started if needed. */
  page: () => Promise<{ url: string } | undefined>;
  /** The address of the app to test, asked for if not known. */
  appUrl: () => Promise<string | undefined>;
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
  private running = false;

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
    this.controller.items.replace([]);
    this.features.clear();
  }

  /** Runs some flows (all when none are given) as if from the Testing panel. */
  runFlows(featureIds: readonly string[] | undefined, mode: Mode): Thenable<void> | void {
    const include = featureIds?.map((id) => this.find(id)).filter((item): item is vscode.TestItem => !!item);
    const request = new vscode.TestRunRequest(include?.length ? include : undefined, undefined, this.profiles[mode]);
    const cancel = new vscode.CancellationTokenSource();
    return this.run(request, cancel.token, mode).finally(() => cancel.dispose());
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

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, mode: Mode): Promise<void> {
    if (this.running) {
      void vscode.window.showInformationMessage('CodeDNA is already testing. Wait for it to finish, or stop it.');
      return;
    }
    const flows = this.flowsOf(request);
    const run = this.controller.createTestRun(request, mode === 'full' ? 'CodeDNA: test for real' : 'CodeDNA: look only', false);
    this.running = true;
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
      if (!runnable.length) return;
      const url = await this.hooks.appUrl();
      if (!url) return void run.appendOutput('No app address: nothing was tested.\r\n');
      if (mode === 'full' && !this.confirmedFull) {
        const pick = await vscode.window.showWarningMessage(
          `“Test for real” fills in forms with test data and presses their buttons on ${url}. Deleting, paying and signing out are always skipped. Use a test copy of your app.`,
          { modal: true },
          'Test for real',
        );
        if (pick !== 'Test for real') return void run.appendOutput('Not confirmed: nothing was tested.\r\n');
        this.confirmedFull = true;
      }
      const cases = new Map<string, vscode.TestItem>();
      for (const flow of runnable) {
        run.enqueued(flow);
        flow.children.forEach((item) => {
          cases.set(item.id, item);
          run.enqueued(item);
        });
      }
      const page = await this.hooks.page();
      if (!page) return void run.appendOutput('CodeDNA didn’t start: see Output → CodeDNA.\r\n');
      const api = new LocalRuns(page.url);
      const started = await api.start({ url, mode, featureIds: runnable.map((flow) => flow.id) });
      if (started.runId) this.shown.add(started.runId);
      run.appendOutput(`Testing ${runnable.length} ${runnable.length === 1 ? 'flow' : 'flows'} on ${url} (${mode === 'full' ? 'for real' : 'looking only'})…\r\n`);
      const stop = token.onCancellationRequested(() => void api.stop());
      let seen = 0;
      let lastLine: string | undefined;
      let current: vscode.TestItem | undefined;
      try {
        for (;;) {
          await sleep(POLL_MS);
          const status = await api.status();
          // The log keeps only its last lines: print the ones after the last line already shown.
          const from = lastLine === undefined ? 0 : status.log.lastIndexOf(lastLine) + 1;
          for (const line of status.log.slice(from)) run.appendOutput(`${line}\r\n`);
          lastLine = status.log.at(-1) ?? lastLine;
          const now = status.current?.featureId && status.current.caseKind ? cases.get(`flow:${status.current.featureId}:${status.current.caseKind}`) : undefined;
          if (now && now !== current) {
            if (now.parent) run.started(now.parent);
            run.started(now);
            current = now;
          }
          for (const check of status.checks.slice(seen)) this.result(run, cases.get(check.id) ?? this.find(check.featureId ?? ''), check);
          seen = status.checks.length;
          if (status.state !== 'running') {
            if (status.state === 'failed') run.appendOutput(`The run stopped: ${status.error ?? 'unknown error'}\r\n`);
            break;
          }
        }
      } finally {
        stop.dispose();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.hooks.log.appendLine(`Test run failed: ${message}`);
      run.appendOutput(`The run failed: ${message}\r\n`);
      void vscode.window.showErrorMessage(`CodeDNA couldn’t test: ${message}`);
    } finally {
      this.running = false;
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
    this.controller.dispose();
  }
}
