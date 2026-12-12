import * as vscode from 'vscode';
import { readFile } from 'node:fs/promises';
import { qaTargetOf, type QaReport, type RepoAnalysis } from '@codedna/shared';
import { analyze } from './cli.js';
import { answers } from './api.js';
import { findDevScript } from './dev-script.js';
import { startDevServer } from './dev-server.js';
import { cliCommand, DEV_PORTS, featureSlug, flowTree, healthSummary, problemsFrom, shellQuote, type FlowItem } from './model.js';
import { AppPanel } from './panel.js';
import { FlowTests } from './testing.js';
import { FlowTree, type Node, type Place } from './tree.js';

/**
 * CodeDNA in VS Code: a sidebar with the app's flows and their test health (click a step to jump
 * to its code), the full app in a tab, and “Test my app” in a terminal. Everything comes from the
 * `codedna` command line, run on this computer.
 */

const SOURCE = /\.(tsx?|jsx?|mjs|cjs|json)$/i;
const IGNORED = /[\\/](node_modules|\.next|\.codedna|\.git|dist|build|out)[\\/]/;

const config = (scope?: vscode.Uri) => vscode.workspace.getConfiguration('codedna', scope);
const command = (scope?: vscode.Uri) => cliCommand(config(scope).get<string>('command'));

/** The app folder: the workspace folder of the open file (or the first one), plus `codedna.appFolder`. */
function findRoot(): vscode.Uri | undefined {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const editor = vscode.window.activeTextEditor;
  const folder = (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) ?? folders[0];
  if (!folder) return undefined;
  const sub = config(folder.uri).get<string>('appFolder', '').trim().replace(/^[\\/]+|[\\/]+$/g, '');
  return sub ? vscode.Uri.joinPath(folder.uri, sub) : folder.uri;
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
  private running: AbortController | undefined;
  private watcher: vscode.FileSystemWatcher | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.OutputChannel,
    private readonly onShow: (shown: Shown | undefined) => void,
  ) {
    this.view = vscode.window.createTreeView('codedna.flows', { treeDataProvider: this.tree, showCollapseAll: true });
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
    if (newRoot || !this.root) this.useRoot(findRoot());
    const root = this.root;
    if (!root) {
      this.analysis = undefined;
      this.tree.clear();
      this.onShow(undefined);
      this.view.message = '';
      return;
    }
    this.running?.abort();
    const running = (this.running = new AbortController());
    if (this.tree.isEmpty) this.view.message = 'Reading your app… The first time, npx downloads CodeDNA.';
    const started = Date.now();
    try {
      await vscode.workspace.fs.createDirectory(this.context.globalStorageUri);
      const out = vscode.Uri.joinPath(this.context.globalStorageUri, `analysis-${featureSlug(root.fsPath)}.json`).fsPath;
      const analysis = await vscode.window.withProgress({ location: { viewId: 'codedna.flows' } }, () => analyze(command(root), root.fsPath, out, running.signal));
      if (running.signal.aborted) return;
      this.analysis = analysis;
      this.log.appendLine(`Read ${root.fsPath} in ${((Date.now() - started) / 1000).toFixed(1)} s: ${analysis.features.length} features.`);
      await this.showHealth();
      if (!running.signal.aborted) return analysis;
    } catch (error) {
      if (running.signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.log.appendLine(`Couldn’t read ${root.fsPath}:\n${message}`);
      if (this.tree.isEmpty) this.view.message = 'Couldn’t read this app. See Output → CodeDNA for why.';
      if (loud) void vscode.window.showErrorMessage(`CodeDNA couldn’t read this app. ${message.split('\n').pop() ?? ''}`, 'Show output').then((pick) => pick && this.log.show());
    } finally {
      if (this.running === running) this.running = undefined;
    }
  }

  /** Reads the app if it hasn't been read yet (the Testing panel asks for its tests). */
  ensureLoaded(): void {
    if (!this.analysis && !this.running) void this.load();
  }

  /** Re-reads only the last test report: quick, so it follows every test run. */
  async showHealth(): Promise<void> {
    const { analysis, root } = this;
    if (!analysis || !root) return;
    if (!analysis.supported) {
      this.tree.clear();
      this.onShow(undefined);
      this.view.message = `CodeDNA reads Next.js (App Router) apps. This folder looks like ${analysis.framework.label}. If your app is in a subfolder, set “CodeDNA: App Folder”.`;
      return;
    }
    const report = await readFile(vscode.Uri.joinPath(root, '.codedna', 'qa-report.json').fsPath, 'utf8')
      .then((text) => JSON.parse(text) as QaReport)
      .catch(() => undefined);
    if (this.analysis !== analysis || this.root !== root) return;
    const parts = flowTree(analysis.features, report);
    this.tree.show(parts, root);
    this.onShow({ root, analysis, report });
    this.view.message = parts.length ? '' : 'No flows found yet: no buttons or forms that do something.';
    this.view.description = parts.length ? healthSummary(parts) : '';
  }

  private useRoot(root: vscode.Uri | undefined): void {
    if (root?.toString() === this.root?.toString()) return;
    this.root = root;
    this.analysis = undefined;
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
    if (!SOURCE.test(uri.fsPath) || IGNORED.test(uri.fsPath) || !uri.fsPath.toLowerCase().startsWith(root.fsPath.toLowerCase())) return;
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
    page: (folder, live) => panel.serverFor(command(folder), folder.fsPath, live),
    appUrl,
    liveTarget: async (folder) => {
      const scope = vscode.workspace.getWorkspaceFolder(folder);
      const script = scope ? await findDevScript(folder.fsPath, scope.uri.fsPath) : undefined;
      const url = await appUrl(folder, `http://localhost:${script?.defaultPort ?? 3000}`);
      if (!url) return undefined;
      const own = await panel.runningUrl();
      if (own && new URL(own).port === new URL(url).port) throw new Error('The app address points to CodeDNA. Choose your project’s app address.');
      return { url, start: (token, output) => startDevServer(folder, url, script, token, output) };
    },
  });
  // Made after the Testing panel's tests, which it fills in.
  const sidebar = new Sidebar(context, log, show);
  tests.controller.resolveHandler = (item) => {
    if (!item) sidebar.ensureLoaded();
  };

  const root = () => {
    const found = sidebar.root ?? findRoot();
    if (!found) void vscode.window.showInformationMessage('Open the folder of a Next.js app first.');
    return found;
  };
  const failed = (what: string) => (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    log.appendLine(`${what}: ${message}`);
    void vscode.window.showErrorMessage(`${what}. ${message.split('\n').pop() ?? ''}`, 'Show output').then((pick) => pick && log.show());
  };

  context.subscriptions.push(
    log,
    sidebar,
    panel,
    problems,
    tests,
    vscode.commands.registerCommand('codedna.testFlows', () => tests.runFlows(undefined, 'look')),
    vscode.commands.registerCommand('codedna.testFlowsForReal', () => tests.runFlows(undefined, 'full')),
    vscode.commands.registerCommand('codedna.liveFlowChecks', async () => {
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showWarningMessage('Live Flow Checks need a trusted workspace to run your app.');
        return;
      }
      if (!root()) return;
      const analysis = await sidebar.load({ newRoot: true, loud: true });
      if (analysis?.supported) await tests.runFlows(undefined, 'full', { revision: analysis.revision });
    }),
    vscode.commands.registerCommand('codedna.testFlow', (node?: Node) => node && node.kind !== 'part' && tests.runFlows([node.flow.feature.id], 'look')),
    vscode.commands.registerCommand('codedna.changeAppUrl', async () => {
      const folder = root();
      if (!folder) return;
      await context.workspaceState.update(`codedna.appUrl:${folder.fsPath}`, undefined);
      await appUrl(folder);
    }),
    vscode.commands.registerCommand('codedna.refresh', () => sidebar.load({ newRoot: true, loud: true })),
    vscode.commands.registerCommand('codedna.open', async () => {
      const folder = root();
      if (folder) await panel.open(command(folder), folder.fsPath).catch(failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.showFlow', async (node?: Node) => {
      const folder = root();
      const flow: FlowItem | undefined = node && node.kind !== 'part' ? node.flow : undefined;
      if (folder) await panel.open(command(folder), folder.fsPath, flow ? `/flow/${flow.slug}` : '').catch(failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.openInBrowser', async () => {
      const folder = root();
      if (folder) await panel.url(command(folder), folder.fsPath).then((url) => vscode.env.openExternal(vscode.Uri.parse(url)), failed('CodeDNA didn’t open'));
    }),
    vscode.commands.registerCommand('codedna.test', () => {
      const folder = root();
      if (!folder) return;
      const terminal = vscode.window.createTerminal({ name: 'CodeDNA test', cwd: folder, iconPath: new vscode.ThemeIcon('beaker') });
      terminal.show();
      terminal.sendText(`${command(folder)} test ${shellQuote(folder.fsPath)}`);
    }),
    vscode.commands.registerCommand('codedna.stop', () => {
      const was = panel.running;
      panel.stop();
      void vscode.window.showInformationMessage(was ? 'CodeDNA stopped.' : 'CodeDNA wasn’t running.');
    }),
    vscode.commands.registerCommand('codedna.openPlace', async (base: vscode.Uri, place: Place) => {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(base, place.path));
      const start = Math.max(0, place.startLine - 1);
      const end = Math.max(start, place.endLine - 1);
      const range = new vscode.Range(start, 0, end, document.lineAt(Math.min(end, document.lineCount - 1)).text.length);
      await vscode.window.showTextDocument(document, { selection: range, preview: true });
    }),
  );
}

export function deactivate(): void {}
