import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import type { RepoAnalysis } from '@codedna/shared';
import { serverUrlFrom, shellQuote } from './model.js';

/**
 * Runs the CodeDNA command line. The extension does no analysis of its own: it asks the same
 * `codedna` that people run in a terminal, so the sidebar and the page always agree.
 */

/** Ends a process and everything it started (npx starts node, which starts the server). */
export function stopTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

function start(command: string, args: string[], cwd: string): ChildProcess {
  return spawn([command, ...args.map((arg) => shellQuote(arg))].join(' '), {
    cwd,
    shell: true,
    windowsHide: true,
    // Its own process group on macOS and Linux, so stopTree can end the server npx started.
    detached: process.platform !== 'win32',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
}

/** The last lines a command printed, for an error message. */
const tail = (text: string) => text.trim().split(/\r?\n/).slice(-6).join('\n');

export class CliError extends Error {}

/** `codedna analyze <folder> --json`, read from a file so nothing printed gets in the way. */
export function analyze(command: string, folder: string, outFile: string, signal?: AbortSignal): Promise<RepoAnalysis> {
  return new Promise((resolve, reject) => {
    const child = start(command, ['analyze', folder, '--json', '--out', outFile], folder);
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const abort = () => stopTree(child);
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => reject(new CliError(`Couldn’t start “${command}”: ${error.message}`)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(new CliError('Stopped.'));
      if (code !== 0) return reject(new CliError(tail(output) || `“${command} analyze” stopped with code ${code}.`));
      readFile(outFile, 'utf8')
        .then((text) => resolve(JSON.parse(text) as RepoAnalysis))
        .catch(() => reject(new CliError(`“${command} analyze” finished but wrote no analysis. ${tail(output)}`)));
    });
  });
}

/** The local CodeDNA page for one folder, kept running while VS Code is open. */
export interface LocalServer {
  url: string;
  child: ChildProcess;
}

export function serve(command: string, folder: string, onExit: (output: string) => void, timeoutMs = 180_000): Promise<LocalServer> {
  return new Promise((resolve, reject) => {
    const child = start(command, [folder, '--no-open', '--no-test'], folder);
    let output = '';
    let ready = false;
    const timer = setTimeout(() => {
      if (ready) return;
      stopTree(child);
      reject(new CliError(`CodeDNA didn’t start within ${Math.round(timeoutMs / 1000)} seconds.\n${tail(output)}`));
    }, timeoutMs);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const url = ready ? undefined : serverUrlFrom(output);
      if (url) {
        ready = true;
        clearTimeout(timer);
        resolve({ url, child });
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new CliError(`Couldn’t start “${command}”: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (ready) onExit(tail(output));
      else reject(new CliError(tail(output) || `CodeDNA stopped with code ${code} before it was ready.`));
    });
  });
}
