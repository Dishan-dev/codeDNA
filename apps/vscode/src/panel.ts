import * as vscode from 'vscode';
import { LocalRuns } from './api.js';
import { serve, stopTree, type LocalServer } from './cli.js';
import { cliKey, type CliCommand } from './model.js';

/**
 * The full CodeDNA app in a VS Code tab. It is the same page `codedna` opens in the browser,
 * served on this computer, shown in a frame. One server per app folder, kept while VS Code runs.
 */
export class AppPanel implements vscode.Disposable {
  private server: { folder: string; command: string; revision: string | undefined; running: Promise<LocalServer> } | undefined;
  private panel: vscode.WebviewPanel | undefined;

  constructor(
    private readonly log: vscode.OutputChannel,
    private readonly extensionUri: vscode.Uri,
  ) {}

  /** Opens the app (or one of its pages, e.g. `/flow/f-1234abcd`) for this folder. */
  async open(command: CliCommand, folder: string, page = ''): Promise<void> {
    const server = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'CodeDNA', cancellable: false },
      async (progress) => {
        progress.report({ message: 'Getting your app ready…' });
        return this.serverFor(command, folder);
      },
    );
    const target = await vscode.env.asExternalUri(vscode.Uri.parse(`${server.url}${page}`));
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel('codedna.app', 'CodeDNA', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'codedna-color.svg');
      this.panel.onDidDispose(() => (this.panel = undefined));
    }
    this.panel.webview.html = frame(target.toString(true));
    this.panel.reveal();
  }

  /** The address of the running page, to open it in the browser instead. */
  async url(command: CliCommand, folder: string): Promise<string> {
    return (await this.serverFor(command, folder)).url;
  }

  /** The running page for this folder, started (and kept) if needed. */
  async serverFor(command: CliCommand, folder: string, live?: { revision: string | undefined }): Promise<LocalServer> {
    const existing = this.server;
    const key = cliKey(command);
    if (existing?.folder === folder && existing.command === key && (!live || (live.revision && existing.revision === live.revision))) return existing.running;
    if (existing && live) {
      const server = await existing.running;
      if (this.server !== existing) return this.serverFor(command, folder, live);
      if ((await new LocalRuns(server.url).status()).state === 'running') throw new Error('A CodeDNA test is already running. Wait for it to finish or cancel it.');
      if (this.server !== existing) return this.serverFor(command, folder, live);
    }
    this.stop();
    this.log.appendLine(`Starting CodeDNA for ${folder}.`);
    const running = serve(command, folder, (output) => {
      this.log.appendLine(`CodeDNA stopped.\n${output}`);
      if (this.server?.running === running) this.server = undefined;
    });
    running.then(
      (server) => this.log.appendLine(`CodeDNA is ready at ${server.url}`),
      (error: Error) => {
        this.log.appendLine(`CodeDNA didn’t start: ${error.message}`);
        if (this.server?.running === running) this.server = undefined;
      },
    );
    this.server = { folder, command: key, revision: live?.revision, running };
    return running;
  }

  get running(): boolean {
    return !!this.server;
  }

  async runningUrl(): Promise<string | undefined> {
    return this.server?.running.then(({ url }) => url, () => undefined);
  }

  stop(): void {
    const current = this.server;
    this.server = undefined;
    current?.running.then((server) => stopTree(server.child), () => undefined);
    this.panel?.dispose();
  }

  dispose(): void {
    this.stop();
  }
}

/** A page that is only a frame around the local app. Its CSP allows no scripts of its own; enableScripts is on only because a frame inherits the webview's sandbox, and the app needs its JavaScript. */
function frame(url: string): string {
  const origin = new URL(url).origin;
  const src = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; style-src 'unsafe-inline';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CodeDNA</title>
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#090c15;color-scheme:dark}iframe{display:block;border:0;width:100%;height:100%}</style>
</head>
<body><iframe src="${src}" title="CodeDNA" allow="clipboard-read; clipboard-write"></iframe></body>
</html>`;
}
