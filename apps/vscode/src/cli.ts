import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { RepoAnalysis } from '@codedna/shared';
import { serverUrlFrom, shellQuote, type CliCommand } from './model.js';
import { TestStartError } from './start-errors.js';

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

function start(command: CliCommand, args: string[], cwd: string): ChildProcess {
  const options = {
    cwd,
    windowsHide: true,
    // Its own process group on macOS and Linux, so stopTree can end the server npx started.
    detached: process.platform !== 'win32',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  };
  if (typeof command !== 'string') return spawn('node', [command.entry, ...args], options);
  return spawn([command, ...args.map((arg) => shellQuote(arg))].join(' '), { ...options, shell: true });
}

export function supportsNode(version: string): boolean {
  const fields = /^v?(\d+)\.(\d+)\.\d+$/.exec(version.trim());
  if (!fields) return false;
  const major = Number(fields[1]);
  const minor = Number(fields[2]);
  return (major === 20 && minor >= 19) || (major === 22 && minor >= 13) || major >= 24;
}

/** The development host can use a sibling checkout. Installed copies stay self-contained. */
export function defaultCliEntry(installed: string, checkout: string, development: boolean): string {
  return development && existsSync(checkout) ? checkout : installed;
}

let checkedNode: Promise<void> | undefined;
export async function checkNode(command: CliCommand): Promise<void> {
  if (typeof command === 'string') return;
  await access(command.entry).catch(() => {
    throw new TestStartError('output', 'CodeDNA’s bundled CLI is missing. Reinstall the extension or set CodeDNA: Command.');
  });
  return checkedNode ??= new Promise<void>((resolve, reject) => {
    execFile('node', ['--version'], { windowsHide: true, timeout: 4000 }, (error, output) => {
      if (!error && supportsNode(output)) resolve();
      else reject(new TestStartError('node', 'CodeDNA needs Node.js 20.19+, 22.13+, or 24+.'));
    });
  }).catch((error: unknown) => { checkedNode = undefined; throw error; });
}

export function playwrightEntry(entry: string): string {
  return join(dirname(dirname(entry)), 'node_modules', 'playwright-core', 'cli.js');
}

/** The last lines a command printed, for an error message. */
const tail = (text: string) => text.trim().split(/\r?\n/).slice(-6).join('\n');

export class CliError extends Error {}

/** `codedna analyze <folder> --json`, read from a file so nothing printed gets in the way. */
export async function analyze(command: CliCommand, folder: string, outFile: string, signal?: AbortSignal): Promise<RepoAnalysis> {
  await checkNode(command);
  if (signal?.aborted) throw new CliError('Stopped.');
  return new Promise((resolve, reject) => {
    const child = start(command, ['analyze', folder, '--json', '--out', outFile], folder);
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const abort = () => stopTree(child);
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (error) => reject(new CliError(`Couldn’t start CodeDNA: ${error.message}`)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(new CliError('Stopped.'));
      if (code !== 0) return reject(new CliError(tail(output) || `CodeDNA stopped with code ${code}.`));
      readFile(outFile, 'utf8')
        .then((text) => resolve(JSON.parse(text) as RepoAnalysis))
        .catch(() => reject(new CliError(`CodeDNA wrote no analysis. ${tail(output)}`)));
    });
  });
}

/** The local CodeDNA page for one folder, kept running while VS Code is open. */
export interface LocalServer {
  url: string;
  child: ChildProcess;
}

export async function serve(command: CliCommand, folder: string, onExit: (output: string) => void, timeoutMs = 180_000): Promise<LocalServer> {
  await checkNode(command);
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
      reject(new CliError(`Couldn’t start CodeDNA: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (ready) onExit(tail(output));
      else reject(new CliError(tail(output) || `CodeDNA stopped with code ${code} before it was ready.`));
    });
  });
}
