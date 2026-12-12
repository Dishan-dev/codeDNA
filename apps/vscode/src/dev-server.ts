import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { answers } from './api.js';
import type { DevScript } from './dev-script.js';

const START_TIMEOUT = 60_000;

/** Start a task only when the app isn't already answering. The caller owns the task for this run. */
export async function startDevServer(folder: vscode.Uri, url: string, script: DevScript | undefined, token: vscode.CancellationToken, output: (line: string) => void): Promise<vscode.TaskExecution | undefined> {
  if (token.isCancellationRequested) return undefined;
  if (await answers(url) || token.isCancellationRequested) return undefined;
  const scope = vscode.workspace.getWorkspaceFolder(folder);
  if (!scope || !script) throw new Error(`Nothing is answering at ${url}. Start your app or add a dev or start script to its package.json.`);

  const command = `${script.manager} run ${script.name}`;
  const port = new URL(url).port;
  const shell = process.platform === 'win32' ? { executable: 'cmd.exe', shellArgs: ['/d', '/c'] } : {};
  const runId = randomUUID();
  const task = new vscode.Task(
    { type: 'shell', codednaRunId: runId }, scope, 'Start app for Live Flow Checks', 'CodeDNA',
    new vscode.ShellExecution(script.manager, ['run', script.name], { ...shell, cwd: folder.fsPath, ...(port ? { env: { PORT: port } } : {}) }),
  );
  output(`Starting ${command} in ${folder.fsPath}. Waiting for ${url}…`);
  let execution: vscode.TaskExecution | undefined;
  let ended = false;
  let ready = false;
  const listener = vscode.tasks.onDidEndTask((event) => {
    if (event.execution === execution || event.execution.task.definition.codednaRunId === runId) ended = true;
  });
  try {
    execution = await vscode.tasks.executeTask(task);
    const deadline = Date.now() + START_TIMEOUT;
    while (!ended && !token.isCancellationRequested && Date.now() < deadline) {
      if (await answers(url, 1_000) && !ended && !token.isCancellationRequested) {
        ready = true;
        return execution;
      }
      if (!ended && !token.isCancellationRequested) await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (token.isCancellationRequested) return undefined;
    throw new Error(ended ? `“${command}” exited before ${url} was ready. Check the CodeDNA task terminal.` : `“${command}” didn’t answer at ${url} within 60 seconds. Check the task terminal and “CodeDNA: App URL”.`);
  } finally {
    listener.dispose();
    if (!ready && !ended) execution?.terminate();
  }
}
