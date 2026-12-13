import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { answers } from './api.js';
import { stopTree } from './cli.js';
import type { DevScript } from './dev-script.js';
import { TestStartError } from './start-errors.js';

export interface AppServer {
  url: string;
  stop?: () => void;
}

/** Read a port announced by the app's process rather than taking it from another website. */
export function announcedAppUrl(output: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\u001b\[[\d;]*m/g, '');
  const lines = plain.split(/\r?\n/);
  for (const line of lines.reverse()) {
    const found = /\b(?:local|listening|running|ready)(?:\s+(?:at|on))?\s*:?\s*(https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?!\d))/i.exec(line);
    const port = Number(found?.[2]);
    if (found?.[1] && port > 0 && port <= 65_535) return found[1].replace('0.0.0.0', '127.0.0.1');
  }
  return undefined;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const address = socket.address();
      socket.close(() => address && typeof address === 'object' ? resolve(address.port) : reject(new Error('Could not find a port.')));
    });
  });
}

/** Start the selected app on a fresh port unless the user has already paired it with an address. */
export async function ensureApp(folder: string, script: DevScript | undefined, paired: string | undefined, signal: AbortSignal, output: (line: string) => void, timeoutMs = 45_000): Promise<AppServer | undefined> {
  if (signal.aborted) return undefined;
  if (paired && await answers(paired, 1_000)) return signal.aborted ? undefined : { url: paired };
  if (signal.aborted) return undefined;
  if (!script) throw new TestStartError('app', 'CodeDNA could not start the app. Choose a folder with a dev or start script.');

  const port = paired ? Number(new URL(paired).port || (paired.startsWith('https:') ? 443 : 80)) : await freePort();
  const defaultUrl = paired ?? `http://127.0.0.1:${port}`;
  const args = ['run', script.name];
  const options = { cwd: folder, env: { ...process.env, PORT: String(port) }, detached: process.platform !== 'win32', windowsHide: true };
  const child = process.platform === 'win32'
    ? spawn(`${script.manager} ${args.join(' ')}`, { ...options, shell: true })
    : spawn(script.manager, args, options);
  const stop = () => stopTree(child);
  let ended = false;
  let ready = false;
  let missing: Error | undefined;
  let log = '';
  const collect = (chunk: Buffer) => {
    const text = chunk.toString();
    log = (log + text).slice(-8_000);
    output(text.trimEnd());
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  child.once('error', (error) => { missing = error; ended = true; });
  child.once('exit', () => { ended = true; });
  signal.addEventListener('abort', stop, { once: true });
  try {
    output(`Starting ${script.manager} ${args.join(' ')} in ${folder}.`);
    const deadline = Date.now() + timeoutMs;
    while (!signal.aborted && !ended && Date.now() < deadline) {
      const url = announcedAppUrl(log) ?? defaultUrl;
      if (await answers(url, 800) && !signal.aborted && !ended) {
        ready = true;
        output(`App ready at ${url}.`);
        return { url, stop: () => { signal.removeEventListener('abort', stop); stop(); } };
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (signal.aborted) return undefined;
    if (missing) throw missing;
    if (ended) throw new TestStartError('output', 'The dev script stopped before the app opened.');
    throw new TestStartError('port', 'CodeDNA could not find the port used by the running app.');
  } finally {
    if (!ready) {
      signal.removeEventListener('abort', stop);
      stop();
    }
  }
}
