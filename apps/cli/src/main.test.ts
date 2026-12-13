import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LearningPlan, RepoAnalysis, RepoBundle } from '@codedna/shared';
import { findRunningApp, main, type Io } from './main.js';
import type { LiveQa } from './qa/live.js';
import type { LocalServer } from './server.js';
import { loadWebUi } from './web-ui.js';
import { changedFiles } from './pr-scope.js';

const fixture = fileURLToPath(new URL('../../../packages/core/fixtures/shop-app', import.meta.url));
// Tests run from source, so point at the built worker of @codedna/node.
const workerUrl = new URL('../../../packages/node/dist/worker.js', import.meta.url);


/** No app is running on localhost in tests, whatever runs on this machine. */
const offline = (async () => {
  throw new TypeError('fetch failed');
}) as unknown as typeof fetch;

async function run(argv: string[], cwd = process.cwd(), extra: Partial<Io> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (text) => out.push(text), err: (text) => err.push(text), cwd, workerUrl, fetch: offline, ...extra });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('codedna analyze', () => {
  it('prints a plain summary of the features it found', async () => {
    const result = await run(['analyze', fixture]);
    expect(result.code).toBe(0);
    expect(result.out).toContain('CodeDNA · shop-app');
    expect(result.out).toContain('Next.js (App Router) · 19 files · 3 pages');
    expect(result.out).toMatch(/\/checkout\s+Place order\s+18 steps · 3 checks · 1 unknown part/);
    expect(result.out).toContain('2 parts can only be known while the app runs.');
    expect(result.out).toContain('Learning path: 4 lessons, easiest first.');
    expect(result.out).toContain('• “Save to favorites” changes data without a sign-in check');
    expect(result.out).toContain('never left it');
  });

  it('prints the full analysis as JSON', async () => {
    const result = await run(['analyze', fixture, '--json']);
    const analysis = JSON.parse(result.out) as RepoAnalysis;
    expect(analysis.schemaVersion).toBe('2.1');
    expect(analysis.features.map((feature) => feature.title)).toContain('Apply coupon');
  });

  it('prints the learning plan as JSON', async () => {
    const result = await run(['analyze', fixture, '--plan']);
    const plan = JSON.parse(result.out) as LearningPlan;
    expect(plan.path).toHaveLength(4);
  });

  it('saves JSON to a file when asked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codedna-cli-'));
    const result = await run(['analyze', fixture, '--out', 'analysis.json'], dir);
    expect(result.code).toBe(0);
    expect(result.err).toBe('Saved the analysis to analysis.json.');
    expect(JSON.parse(readFileSync(join(dir, 'analysis.json'), 'utf8')).framework.id).toBe('next-app-router');
    rmSync(dir, { recursive: true, force: true });
  });

  it('explains wrong usage and missing folders kindly', async () => {
    expect(await run(['explode'])).toMatchObject({ code: 1, err: expect.stringContaining('Unknown command “explode”') });
    expect(await run(['analyze', '--nope'])).toMatchObject({ code: 2, err: expect.stringContaining('Unknown option “--nope”') });
    expect(await run(['analyze', '--out'])).toMatchObject({ code: 2 });
    expect(await run(['--port', '80'])).toMatchObject({ code: 2, err: expect.stringContaining('between 1024 and 65535') });
    expect(await run(['--json'])).toMatchObject({ code: 2, err: expect.stringContaining('go with “codedna analyze”') });
    expect(await run(['analyze', join(tmpdir(), 'codedna-does-not-exist')])).toMatchObject({ code: 1, err: expect.stringContaining('There is no folder') });
    const empty = mkdtempSync(join(tmpdir(), 'codedna-empty-'));
    expect(await run(['analyze', empty])).toMatchObject({ code: 1, err: expect.stringContaining('no TypeScript or JavaScript files') });
    rmSync(empty, { recursive: true, force: true });
    expect((await run(['--help'])).out).toContain('codedna [folder]');
  });
});

it('tests only flows affected by Git changes and writes a PR summary', async ({ skip }) => {
  const root = mkdtempSync(join(tmpdir(), 'codedna-pr-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const visited: string[] = [];
  const server = createServer((request, response) => {
    visited.push(request.url ?? '');
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<button>Open panel</button>');
  });
  try {
    mkdirSync(join(root, 'app', 'other'), { recursive: true });
    writeFileSync(join(root, 'app', 'shared.ts'), 'export function toggle() { return true; }');
    writeFileSync(join(root, 'app', 'page.tsx'), `import { toggle } from './shared';
      export default function Page() { return <button onClick={toggle}>Open panel</button>; }`);
    writeFileSync(join(root, 'app', 'other', 'page.tsx'), 'export default function Page() { return <button onClick={() => Boolean(1)}>Open other</button>; }');
    git('init', '--template=');
    git('add', 'app');
    git('-c', 'user.name=CodeDNA Test', '-c', 'user.email=qa@example.test', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Fixture');
    const noChanges = await run(['test', '--changed-from', 'HEAD'], root);
    expect(noChanges.code).toBe(0);
    expect(readFileSync(join(root, '.codedna', 'pr-summary.md'), 'utf8')).toContain('There were no affected flows to run.');
    writeFileSync(join(root, 'app', 'shared.ts'), 'export function toggle() { return false; }');
    expect(await changedFiles(root, 'HEAD')).toEqual(['app/shared.ts']);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture did not start');
    const result = await run(['test', '--changed-from', 'HEAD', '--url', `http://127.0.0.1:${address.port}`, '--yes'], root);
    if (result.out.includes('No browser found')) return skip();
    expect(result.code, `${result.out}\n${result.err}`).toBe(0);
    expect(visited).not.toContain('/other');
    const summary = readFileSync(join(root, '.codedna', 'pr-summary.md'), 'utf8');
    expect(summary).toContain('1 traced flow to 1 changed file');
    expect(summary).toContain('Open panel');
    expect(summary).not.toContain('Open other');
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
}, 45_000);

it('exports one CodeTour per traced flow with linked lines and keeps an edited tour', async () => {
  const root = mkdtempSync(join(tmpdir(), 'codedna-tours-'));
  try {
    cpSync(fixture, root, { recursive: true });
    const scan = await run(['analyze', '--json'], root);
    const analysis = JSON.parse(scan.out) as RepoAnalysis;
    expect((await run(['export-tours'], root)).code).toBe(0);
    const files = readdirSync(join(root, '.tours')).filter((file) => file.endsWith('.tour'));
    expect(files).toHaveLength(analysis.features.length);
    const order = analysis.features.find((feature) => feature.title === 'Place order')!;
    const path = join(root, '.tours', files.find((file) => file.startsWith('place-order-'))!);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ title: order.title, steps: order.steps.map((step) => ({ file: step.code.path, line: step.code.highlightLine })) });
    writeFileSync(path, 'Edited tour');
    expect((await run(['export-tours'], root)).out).toContain(`Kept ${files.length} existing tours`);
    expect(readFileSync(path, 'utf8')).toBe('Edited tour');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

describe('codedna (learn)', () => {
  it('reads the app, builds lessons and serves them on localhost', async () => {
    const opened: string[] = [];
    let server: LocalServer | undefined;
    const result = await run([fixture, '--port', '4790'], process.cwd(), {
      loadUi: async () => (_request, response) => response.end('learning UI'),
      open: (url) => opened.push(url),
      onServer: (started) => (server = started),
    });
    try {
      expect(result.code).toBe(0);
      expect(result.out).toContain('Reading your files… (19 files)');
      expect(result.out).toContain('4 lessons ready for Snackshop.');
      expect(opened).toEqual([`${server!.url}/r/local-snackshop`]);
      const bundle = (await (await fetch(`${server!.url}/api/local/bundle/local-snackshop`)).json()) as RepoBundle;
      expect(bundle).toMatchObject({ id: 'local-snackshop', name: 'Snackshop', source: 'local' });
      expect(bundle.plan.path).toHaveLength(4);
      expect(await (await fetch(`${server!.url}/r/local-snackshop`)).text()).toBe('learning UI');
    } finally {
      await server?.close();
    }
  });

  it('tests the running app straight away, looking only, and says so', async () => {
    const asked: unknown[] = [];
    let server: LocalServer | undefined;
    const live: LiveQa = { status: () => ({ state: 'running', checks: [], log: [] }), start: async (request) => void asked.push(request), stop: () => undefined };
    const answersOn3001 = (async (url: string) => {
      if (url !== 'http://localhost:3001') throw new TypeError('fetch failed');
      return new Response('ok');
    }) as unknown as typeof fetch;
    const result = await run([fixture, '--no-open', '--port', '4796'], process.cwd(), { loadUi: async () => (_request, response) => response.end(), onServer: (started) => (server = started), fetch: answersOn3001, liveQa: () => live });
    await server?.close();
    expect(asked).toEqual([{ url: 'http://localhost:3001', mode: 'look', kind: 'flows' }]);
    expect(result.out).toContain('Found your app at http://localhost:3001. Testing every flow, looking only');
  });

  it('does not test with --no-test, and says how to start when no app runs', async () => {
    const asked: unknown[] = [];
    const live: LiveQa = { status: () => ({ state: 'idle', checks: [], log: [] }), start: async (request) => void asked.push(request), stop: () => undefined };
    let server: LocalServer | undefined;
    const quiet = await run([fixture, '--no-open', '--no-test', '--port', '4797'], process.cwd(), { loadUi: async () => (_request, response) => response.end(), onServer: (started) => (server = started), liveQa: () => live });
    await server?.close();
    const none = await run([fixture, '--no-open', '--port', '4798'], process.cwd(), { loadUi: async () => (_request, response) => response.end(), onServer: (started) => (server = started), liveQa: () => live });
    await server?.close();
    expect(asked).toEqual([]);
    expect(quiet.out).not.toContain('Start your app');
    expect(none.out).toContain('Start your app (for example “npm run dev”), then press Test my app on the page.');
  });

  it('finds a running app on the lowest usual port, skipping its own', async () => {
    const up = new Set(['http://localhost:3000', 'http://localhost:5173']);
    const fake = (async (url: string) => {
      if (!up.has(url)) throw new TypeError('fetch failed');
      return new Response('ok');
    }) as unknown as typeof fetch;
    expect(await findRunningApp(fake)).toBe('http://localhost:3000');
    expect(await findRunningApp(fake, [3000])).toBe('http://localhost:5173');
    expect(await findRunningApp(offline)).toBeUndefined();
  });

  it('keeps help short, with the rest behind --advanced', async () => {
    const short = await run(['--help']);
    expect(short.out).toContain('codedna test [folder]');
    expect(short.out).toContain('--for-real');
    expect(short.out).not.toContain('codedna analyze [folder]');
    const advanced = await run(['help', '--advanced']);
    expect(advanced.out).toContain('codedna analyze');
    expect(advanced.out).toContain('--json');
    expect(advanced.out).toContain('3000, 3001');
  });

  it('does not open the browser with --no-open', async () => {
    const opened: string[] = [];
    let server: LocalServer | undefined;
    await run([fixture, '--no-open', '--port', '4795'], process.cwd(), {
      loadUi: async () => (_request, response) => response.end(),
      open: (url) => opened.push(url),
      onServer: (started) => (server = started),
    });
    await server?.close();
    expect(opened).toEqual([]);
  });

  it('says how to build the learning app when it is missing', async () => {
    const result = await run([fixture, '--no-open'], process.cwd(), { loadUi: () => loadWebUi(join(tmpdir(), 'codedna-no-web-build')) });
    expect(result.code).toBe(1);
    expect(result.err).toContain('Run “pnpm build”');
  });
});
