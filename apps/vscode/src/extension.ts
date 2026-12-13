import * as vscode from 'vscode';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { qaTargetOf, validateQaReport, type QaReport, type RepoAnalysis } from '@codedna/shared';
import { analyze, checkNode, defaultCliEntry, playwrightEntry } from './cli.js';
import { answers, LocalRuns, localAppTitle } from './api.js';
import { findDevScript, pickAppFolder } from './dev-script.js';
import { startDevServer } from './dev-server.js';
import { approveTestCopy, cliCommand, DEV_PORTS, featureSlug, flowTree, healthSummary, problemsFrom, replayFile, type CliCommand, type FlowItem } from './model.js';
import { AppPanel } from './panel.js';
import { FlowTests } from './testing.js';
import { FlowTree, type Node, type Place } from './tree.js';
import { ensureApp } from './start-app.js';
import { testHelp, TestStartError, wordingFallback } from './start-errors.js';

/**
 * CodeDNA in VS Code: a sidebar with the app's flows and their test health (click a step to jump
 * to its code), the full app in a tab, and “Test my app” in a terminal. Everything comes from the
 * `codedna` command line, run on this computer.
 */

const SOURCE = /\.(tsx?|jsx?|mjs|cjs|json)$/i;
const IGNORED = /[\\/](node_modules|\.next|\.codedna|\.git|dist|build|out)[\\/]/;

const config = (scope?: vscode.Uri) => vscode.workspace.getConfiguration('codedna', scope);

/** The open file's workspace wins, then the closest app or the explicit subfolder. */
async function findRoot(): Promise<vscode.Uri | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const editor = vscode.window.activeTextEditor;
  const folder = (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) ?? folders[0];
  if (!folder) return undefined;
  const sub = config(folder.uri).get<string>('appFolder', '').trim().replace(/^[\\/]+|[\\/]+$/g, '');
  if (sub) {
    const app = vscode.Uri.joinPath(folder.uri, sub);
    const path = relative(folder.uri.fsPath, app.fsPath);
    if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new TestStartError('app', 'Choose an app folder inside this workspace.');
    return app;
  }
  const active = editor?.document.uri.fsPath;
  const direct = await pickAppFolder(folder.uri.fsPath, active, []);
  if (direct) return vscode.Uri.file(direct);
  const manifests = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, '**/package.json'),
    '**/{node_modules,.git,.next,.next-*,.pnpm-store,.turbo,.codedna,dist,out,build,bench,fixtures,examples}/**',
    120,
  );
  const possible = manifests.map((uri) => vscode.Uri.joinPath(uri, '..').fsPath);
  const app = await pickAppFolder(folder.uri.fsPath, active, possible);
  return app ? vscode.Uri.file(app) : folder.uri;
}

/** What was read and tested, for the Testing and Problems panels. */
interface Shown {
  root: vscode.Uri;
  analysis: RepoAnalysis;
  report: QaReport | undefined;
}

class Sidebar implements vscode.Disposable {
  readonly tree = new FlowTree(undefined);
  readonly view: vscode.TreeView<Node>;
  root: vscode.Uri | undefined;
  private analysis: RepoAnalysis | undefined;
  private readonly flowWording = new Map<string, { hash: string; title: string }>();
  private healthRead = 0;
  private summary = '';
  private runProgress: string | undefined;
  private running: AbortController | undefined;
  private watcher: vscode.FileSystemWatcher | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.OutputChannel,
    private readonly onShow: (shown: Shown | undefined) => void,
    private readonly command: (folder: vscode.Uri) => CliCommand,
    private readonly help: (error: unknown, folder: vscode.Uri | undefined) => void,
  ) {
    this.view = vscode.window.createTreeView('codedna.flows', { treeDataProvider: this.tree });
    this.disposables.push(
      this.view,
      this.view.onDidChangeVisibility(({ visible }) => visible && !this.analysis && !this.running && void this.load()),
      vscode.workspace.onDidSaveTextDocument((document) => this.saved(document.uri)),
      vscode.workspace.onDidChangeConfiguration((event) => event.affectsConfiguration('codedna') && void this.load({ newRoot: true })),
    );
    if (this.view.visible) void this.load();
  }

  /** Reads the app again. `newRoot` picks the folder again (after a settings change or a refresh). */
  async load({ newRoot = false, loud = false }: { newRoot?: boolean; loud?: boolean } = {}): Promise<RepoAnalysis | undefined> {
    this.running?.abort();
    const running = (this.running = new AbortController());
    if (this.tree.isEmpty) this.view.message = 'Reading your app…';
    const started = Date.now();
    try {
      const root = newRoot || !this.root ? await findRoot() : this.root;
      if (running.signal.aborted) return;
      this.useRoot(root);
      if (!root) {
        this.view.message = '';
        if (loud) this.help(new TestStartError('app', 'Open the folder that contains your Next.js app.'), undefined);
        return;
      }
      await vscode.workspace.fs.createDirectory(this.context.globalStorageUri);
      const out = vscode.Uri.joinPath(this.context.globalStorageUri, `analysis-${featureSlug(root.fsPath)}.json`).fsPath;
      const analysis = await vscode.window.withProgress({ location: { viewId: 'codedna.flows' } }, () => analyze(this.command(root), root.fsPath, out, running.signal));
      if (running.signal.aborted) return;
      this.analysis = analysis;
      this.log.appendLine(`Read ${root.fsPath} in ${((Date.now() - started) / 1000).toFixed(1)} s: ${analysis.features.length} features.`);
      await this.showHealth();
      if (!running.signal.aborted) return analysis;
    } catch (error) {
      if (running.signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.log.appendLine(`Couldn’t read ${this.root?.fsPath ?? 'this workspace'}:\n${message}`);
      if (this.tree.isEmpty) this.view.message = 'Couldn’t read this app. See Output → CodeDNA for why.';
      if (loud) this.help(error, this.root);
    } finally {
      if (this.running === running) this.running = undefined;
    }
  }

  /** Reads the app if it hasn't been read yet (the Testing panel asks for its tests). */
  ensureLoaded(): void {
    if (!this.analysis && !this.running) void this.load();
  }

  get revision(): string | undefined {
    return this.analysis?.revision;
  }

  async nameFlow(root: vscode.Uri, flow: FlowItem, title: string): Promise<void> {
    if (this.root?.toString() !== root.toString() || !this.analysis?.features.some((feature) => feature.id === flow.feature.id && feature.contentHash === flow.feature.contentHash)) return;
    this.flowWording.set(flow.feature.id, { hash: flow.feature.contentHash, title });
    await this.showHealth();
  }

  /** Re-reads only the last test report: quick, so it follows every test run. */
  async showHealth(): Promise<void> {
    const { analysis, root } = this;
    if (!analysis || !root) return;
    const reading = ++this.healthRead;
    if (!analysis.supported) {
      this.tree.clear();
      this.onShow(undefined);
      this.summary = '';
      this.view.description = '';
      this.view.message = `CodeDNA reads Next.js (App Router) apps. This folder looks like ${analysis.framework.label}. If your app is in a subfolder, set “CodeDNA: App Folder”.`;
      return;
    }
    const report = await readFile(vscode.Uri.joinPath(root, '.codedna', 'qa-report.json').fsPath, 'utf8')
      .then((text) => {
        const result = validateQaReport(JSON.parse(text));
        return 'report' in result ? result.report : undefined;
      })
      .catch(() => undefined);
    if (this.analysis !== analysis || this.root !== root || this.healthRead !== reading) return;
    const parts = flowTree(analysis.features, report);
    for (const part of parts) for (const flow of part.flows) {
      const wording = this.flowWording.get(flow.feature.id);
      if (wording?.hash !== flow.feature.contentHash) continue;
      flow.title = wording.title;
      flow.aiTitle = true;
    }
    this.tree.show(parts, root);
    this.onShow({ root, analysis, report });
    this.view.message = parts.length ? '' : 'No flows found yet: no buttons or forms that do something.';
    this.summary = parts.length ? healthSummary(parts) : '';
    this.view.description = this.runProgress ?? this.summary;
  }

  progress(folder: vscode.Uri, message?: string): void {
    if (this.root?.toString() !== folder.toString()) return;
    this.runProgress = message;
    this.view.description = message ?? this.summary;
  }

  private useRoot(root: vscode.Uri | undefined): void {
    if (root?.toString() === this.root?.toString()) return;
    this.root = root;
    this.analysis = undefined;
    this.flowWording.clear();
    this.summary = '';
    this.runProgress = undefined;
    this.view.description = '';
    this.tree.clear();
    this.onShow(undefined);
    this.watcher?.dispose();
    this.watcher = undefined;
    if (!root) return;
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '.codedna/qa-report.json'));
    const update = () => void this.showHealth();
    this.watcher.onDidCreate(update);
    this.watcher.onDidChange(update);
    this.watcher.onDidDelete(update);
  }

  /** A saved source file in the app: read it again, once the saving stops. */
  private saved(uri: vscode.Uri): void {
    const root = this.root;
    if (!root || !this.analysis || !config(root).get<boolean>('refreshOnSave', true)) return;
    const path = relative(root.fsPath, uri.fsPath);
    if (!SOURCE.test(uri.fsPath) || IGNORED.test(uri.fsPath) || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.load(), 1500);
  }

  dispose(): void {
    clearTimeout(this.saveTimer);
    this.running?.abort();
    this.watcher?.dispose();
    for (const disposable of this.disposables) disposable.dispose();
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('CodeDNA');
  const panel = new AppPanel(log, context.extensionUri);
  const installed = vscode.Uri.joinPath(context.extensionUri, 'dist', 'cli', 'dist', 'cli.js').fsPath;
  const checkout = vscode.Uri.joinPath(context.extensionUri, '..', 'cli', 'dist', 'cli.js').fsPath;
  const bundledEntry = defaultCliEntry(installed, checkout, context.extensionMode !== vscode.ExtensionMode.Production);
  const command = (folder: vscode.Uri) => cliCommand(vscode.workspace.isTrusted ? config(folder).get<string>('command') : undefined, bundledEntry);
  function task(folder: vscode.Uri, title: string, executable: string, args: string[]) {
    const execution = new vscode.ProcessExecution(executable, args, { cwd: folder.fsPath });
    const job = new vscode.Task({ type: 'codedna' }, vscode.workspace.getWorkspaceFolder(folder) ?? vscode.TaskScope.Workspace, title, 'CodeDNA', execution);
    job.presentationOptions = { reveal: vscode.TaskRevealKind.Always };
    return vscode.tasks.executeTask(job);
  }
  const help = (error: unknown, folder: vscode.Uri | undefined) => {
    log.appendLine(error instanceof Error ? error.message : String(error));
    const tip = testHelp(error);
    const showMessage = tip.help === 'wording' ? vscode.window.showInformationMessage
      : tip.help === 'login' ? vscode.window.showWarningMessage : vscode.window.showErrorMessage;
    const action = tip.help === 'app' && !folder ? 'Open Folder' : tip.action;
    void showMessage(tip.message, action).then(async (choice) => {
      if (!choice) return;
      if (tip.help === 'app') {
        if (folder) await vscode.commands.executeCommand('workbench.action.openSettings', 'codedna.appFolder');
        else await vscode.commands.executeCommand('vscode.openFolder');
      } else if (tip.help === 'port') {
        await vscode.commands.executeCommand('workbench.action.openSettings', 'codedna.appUrl');
      } else if (tip.help === 'node') {
        await vscode.env.openExternal(vscode.Uri.parse('https://nodejs.org/en/download'));
      } else if (tip.help === 'browser' && folder) {
        await checkNode({ entry: bundledEntry });
        await task(folder, 'Install Chromium', 'node', [playwrightEntry(bundledEntry), 'install', 'chromium']);
      } else if (tip.help === 'login' && folder) {
        await panel.open(command(folder), folder.fsPath, '/qa');
      } else if (tip.help === 'wording' && folder) {
        await panel.open(command(folder), folder.fsPath, '/more');
      } else log.show();
    }).then(undefined, (failure: unknown) => { log.appendLine(String(failure)); log.show(); });
  };
  const problems = vscode.languages.createDiagnosticCollection('codedna');
  const show = (shown: Shown | undefined) => {
    problems.clear();
    if (!shown) return tests.clear();
    tests.sync(flowTree(shown.analysis.features, shown.report, true), shown.root, shown.report);
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const problem of problemsFrom(shown.analysis.features, shown.report)) {
      const diagnostic = new vscode.Diagnostic(new vscode.Range(problem.line - 1, 0, problem.endLine - 1, 1000), problem.message, problem.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
      diagnostic.source = 'CodeDNA';
      diagnostic.code = 'flow';
      byFile.set(problem.path, [...(byFile.get(problem.path) ?? []), diagnostic]);
    }
    for (const [path, list] of byFile) problems.set(vscode.Uri.joinPath(shown.root, path), list);
  };
  /** The app to test: the setting, else the address used last time, else what answers on localhost (asked once). */
  const appUrl = async (folder: vscode.Uri, liveDefault?: string): Promise<string | undefined> => {
    const isAllowed = (url: string) => {
      if (!liveDefault) return true;
      const target = qaTargetOf(url);
      return 'kind' in target && target.kind === 'local';
    };
    const set = config(folder).get<string>('appUrl', '').trim();
    if (set && isAllowed(set)) return set;
    const key = `codedna.appUrl:${folder.fsPath}`;
    const saved = context.workspaceState.get<string>(key);
    const last = saved && isAllowed(saved) ? saved : undefined;
    if (last && ((await answers(last)) || liveDefault)) return last;
    const own = await panel.runningUrl();
    const ports = liveDefault ? [Number(new URL(liveDefault).port)] : DEV_PORTS;
    let found: string | undefined;
    for (const port of ports) {
      if (own && String(port) === new URL(own).port) continue;
      if (await answers(`http://localhost:${port}`, 800)) {
        found = `http://localhost:${port}`;
        break;
      }
    }
    const picked = await vscode.window.showInputBox({
      title: 'Which app should CodeDNA test?',
      value: found ?? last ?? liveDefault ?? 'http://localhost:3000',
      prompt: found ? `Found an app at ${found}. Press Enter to test it, or type another address.` : liveDefault ? 'Enter the localhost address your app uses. CodeDNA can start it if needed.' : 'Nothing answers on the usual ports. Start your app (e.g. npm run dev), then give its address.',
      validateInput: (value) => (/^https?:\/\/\S+$/i.test(value.trim()) && isAllowed(value) ? undefined : 'Enter an address like http://localhost:3000.'),
      ignoreFocusOut: true,
    });
    if (!picked) return undefined;
    await context.workspaceState.update(key, picked.trim());
    return picked.trim();
  };
  const tests = new FlowTests({
    log,
    help,
    progress: (folder, message) => sidebar.progress(folder, message),
    page: (folder, live) => panel.serverFor(command(folder), folder.fsPath, live),
    appUrl,
    startApp: async (folder, signal, output) => {
      const scope = vscode.workspace.getWorkspaceFolder(folder);
      const known = config(folder).get<string>('appUrl', '').trim() || context.workspaceState.get<string>(`codedna.appUrl:${folder.fsPath}`);
      const parsed = known ? qaTargetOf(known) : undefined;
      if (parsed && (!('kind' in parsed) || parsed.kind !== 'local')) {
        throw new TestStartError('port', 'Test my app uses a local app address such as http://localhost:3000.');
      }
      const running = await panel.runningUrl();
      const paired = parsed && 'kind' in parsed ? parsed.url : undefined;
      if (paired && running && new URL(running).port === new URL(paired).port) {
        throw new TestStartError('port', 'The app address points to CodeDNA. Choose the address of your project.');
      }
      const script = scope ? await findDevScript(folder.fsPath, scope.uri.fsPath) : undefined;
      return ensureApp(folder.fsPath, script, paired, signal, output);
    },
    confirmLook: (folder) => approveTestCopy(
      context.workspaceState, folder.fsPath, undefined,
      () => vscode.window.showWarningMessage(
        'Use a test copy of your app. CodeDNA may start its dev script, look for controls and follow links.',
        { modal: true, detail: folder.fsPath }, 'Use this test copy',
      ).then(Boolean),
    ),
    confirmFull: (folder, url, title) => approveTestCopy(
      context.workspaceState, folder.fsPath, url,
      () => vscode.window.showWarningMessage(
        `CodeDNA will fill forms and press buttons at ${url}.${title ? ` The page is titled “${title}”.` : ''} Use a test copy of the app in ${folder.fsPath}.`,
        { modal: true }, 'Use this test copy',
      ).then(Boolean),
    ),
    liveTarget: async (folder) => {
      const scope = vscode.workspace.getWorkspaceFolder(folder);
      const script = scope ? await findDevScript(folder.fsPath, scope.uri.fsPath) : undefined;
      const url = await appUrl(folder, `http://localhost:${script?.defaultPort ?? 3000}`);
      if (!url) return undefined;
      const own = await panel.runningUrl();
      if (own && new URL(own).port === new URL(url).port) throw new Error('The app address points to CodeDNA. Choose your project’s app address.');
      return { url, title: await localAppTitle(url), start: (token, output) => startDevServer(folder, url, script, token, output) };
    },
  });
  // Made after the Testing panel's tests, which it fills in.
  const sidebar = new Sidebar(context, log, show, command, help);
  tests.controller.resolveHandler = (item) => {
    if (!item) sidebar.ensureLoaded();
  };

  const root = async () => {
    const found = sidebar.root ?? await findRoot().catch((error: unknown) => { help(error, undefined); return undefined; });
    if (!found) void vscode.window.showInformationMessage('Open the folder of a Next.js app first.');
    return found;
  };
  const failed = (what: string) => (error: unknown) => {
    log.appendLine(what);
    help(error, sidebar.root);
  };
  let launching = false;
  const testMyApp = async (deep = false) => {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage('Trust the workspace before CodeDNA starts your app.');
      return;
    }
    if (launching) return;
    launching = true;
    try {
      const analysis = await sidebar.load({ newRoot: true, loud: true });
      if (!analysis) return;
      if (!analysis.supported) {
        help(new TestStartError('app', 'Choose the folder containing a Next.js App Router app.'), sidebar.root);
        return;
      }
      await vscode.commands.executeCommand('codedna.flows.focus').then(undefined, () => undefined);
      await tests.runFlows(undefined, deep ? 'full' : 'look', { revision: analysis.revision, app: 'auto', ...(deep ? { deep } : {}) });
    } finally {
      launching = false;
    }
  };

  context.subscriptions.push(
    log,
    sidebar,
    panel,
    problems,
    tests,
    vscode.commands.registerCommand('codedna.testMyApp', () => testMyApp()),
    vscode.commands.registerCommand('codedna.testFlows', () => testMyApp()),
    vscode.commands.registerCommand('codedna.deepFlowChecks', () => testMyApp(true)),
    vscode.commands.registerCommand('codedna.testFlowsForReal', () => tests.runFlows(undefined, 'full')),
    vscode.commands.registerCommand('codedna.liveFlowChecks', async () => {
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showWarningMessage('Live Flow Checks need a trusted workspace to run your app.');
        return;
      }
      const analysis = await sidebar.load({ newRoot: true, loud: true });
      if (analysis?.supported) await tests.runFlows(undefined, 'full', { revision: analysis.revision, app: 'visible' });
    }),
    vscode.commands.registerCommand('codedna.testFlow', (node?: Node) => node && node.kind !== 'part' && tests.runFlows([node.flow.feature.id], 'look')),
    vscode.commands.registerCommand('codedna.watchReplay', async (selection?: string | Node) => {
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showWarningMessage('Trust this workspace before opening a replay.');
        return;
      }
      const folder = await root();
      if (!folder) return;
      let trace = typeof selection === 'string' ? selection : selection?.kind === 'flow' ? selection.flow.trace : undefined;
      if (!trace) {
        const path = vscode.Uri.joinPath(folder, '.codedna', 'qa-report.json');
        const report = await readFile(path.fsPath, 'utf8').then((text) => JSON.parse(text) as QaReport).catch(() => undefined);
        const traces = report?.suites?.flatMap((suite) => suite.checks.filter((check) => replayFile(check.trace)).map((check) => ({ label: check.title, trace: check.trace }))) ?? [];
        if (!traces.length) {
          void vscode.window.showInformationMessage('There are no saved browser replays for this project.');
          return;
        }
        trace = (await vscode.window.showQuickPick(traces, { placeHolder: 'Choose a browser replay' }))?.trace;
        if (!trace) return;
      }
      const file = replayFile(trace);
      if (!file) return;
      const href = vscode.Uri.joinPath(folder, file).fsPath;
      const archive = await Promise.all([realpath(folder.fsPath), realpath(href), stat(href)]).catch(() => undefined);
      const pathInProject = archive && relative(archive[0], archive[1]);
      if (!archive?.[2].isFile() || !pathInProject || pathInProject === '..' || pathInProject.startsWith(`..${sep}`) || isAbsolute(pathInProject)) {
        void vscode.window.showWarningMessage('The replay archive is missing from this project.');
        return;
      }
      const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
      const execution = new vscode.ShellExecution(npx, ['--yes', 'playwright@1.58.2', 'show-trace', file], { cwd: folder.fsPath });
      const task = new vscode.Task({ type: 'codedna' }, vscode.TaskScope.Workspace, 'Watch replay', 'CodeDNA', execution);
      await vscode.tasks.executeTask(task).then(undefined, failed('CodeDNA couldn’t open the replay'));
    }),
    vscode.commands.registerCommand('codedna.changeAppUrl', async () => {
      const folder = await root();
      if (!folder) return;
      await context.workspaceState.update(`codedna.appUrl:${folder.fsPath}`, undefined);
      await appUrl(folder);
    }),
    vscode.commands.registerCommand('codedna.refresh', () => sidebar.load({ newRoot: true, loud: true })),
    vscode.commands.registerCommand('codedna.collapseFlows', async () => {
      await vscode.commands.executeCommand('codedna.flows.focus');
      await vscode.commands.executeCommand('list.collapseAll');
    }),
    vscode.commands.registerCommand('codedna.open', async () => {
      const folder = await root();
      if (folder) await panel.open(command(folder), folder.fsPath).catch(failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.showFlow', async (node?: Node) => {
      const folder = await root();
      const flow: FlowItem | undefined = node && node.kind !== 'part' ? node.flow : undefined;
      if (folder) await panel.open(command(folder), folder.fsPath, flow ? `/flow/${flow.slug}` : '').catch(failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.polishFlowName', async (node?: Node) => {
      if (node?.kind !== 'flow' || !vscode.workspace.isTrusted) return;
      const folder = sidebar.root;
      if (!folder) return;
      await vscode.window.withProgress({ location: { viewId: 'codedna.flows' } }, async () => {
        const page = await panel.serverFor(command(folder), folder.fsPath, { revision: sidebar.revision });
        const wording = await new LocalRuns(page.url).flowWording(node.flow.feature.id);
        if (wording?.source === 'ai' || wording?.source === 'cache') await sidebar.nameFlow(folder, node.flow, wording.text);
        else help(wordingFallback(wording?.source === 'template' ? wording.reason : undefined), folder);
      }).then(undefined, () => help(wordingFallback(), folder));
    }),
    vscode.commands.registerCommand('codedna.openInBrowser', async () => {
      const folder = await root();
      if (folder) await panel.url(command(folder), folder.fsPath).then((url) => vscode.env.openExternal(vscode.Uri.parse(url)), failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.test', async () => {
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showWarningMessage('Trust the workspace before running its tests.');
        return;
      }
      const folder = await root();
      if (!folder) return;
      const runner = command(folder);
      if (typeof runner === 'string') {
        const terminal = vscode.window.createTerminal({ name: 'CodeDNA test', cwd: folder, iconPath: new vscode.ThemeIcon('beaker') });
        terminal.show();
        terminal.sendText(`${runner} test`);
      } else await checkNode(runner).then(() => task(folder, 'Run the full test', 'node', [runner.entry, 'test'])).catch(failed('CodeDNA couldn’t start the full test'));
    }),
    vscode.commands.registerCommand('codedna.stop', () => {
      const was = panel.running;
      panel.stop();
      void vscode.window.showInformationMessage(was ? 'CodeDNA stopped.' : 'CodeDNA wasn’t running.');
    }),
    vscode.commands.registerCommand('codedna.openPlace', async (base: vscode.Uri | string, place: Place) => {
      const folder = typeof base === 'string' ? vscode.Uri.parse(base) : base;
      if (!folder || !vscode.workspace.getWorkspaceFolder(folder) || typeof place?.path !== 'string' || isAbsolute(place.path)) return;
      const file = vscode.Uri.joinPath(folder, place.path);
      const path = relative(folder.fsPath, file.fsPath);
      if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) return;
      try {
        const document = await vscode.workspace.openTextDocument(file);
        const line = (value: number) => Number.isInteger(value) ? Math.max(0, Math.min(document.lineCount - 1, value - 1)) : 0;
        const start = line(place.startLine);
        const end = Math.max(start, line(place.endLine));
        await vscode.window.showTextDocument(document, { selection: new vscode.Range(start, 0, end, document.lineAt(end).text.length), preview: true });
      } catch (error) {
        log.appendLine(`Couldn’t open ${place.path}: ${String(error)}`);
        void vscode.window.showInformationMessage('This source file could not be opened. Try reading the app again.');
      }
    }),
  );
}

export function deactivate(): void {}
