import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Browser, LaunchOptions } from 'playwright-core';
import { JOURNEYS_FILE, buildJourneys, isDestructiveFlow, qaPlanFor, qaTriggerOf, validateQaReport, type Feature, type QaCheck, type QaLiveRun, type QaReport, type RepoBundle } from '@codedna/shared';
import { main, type Io } from '../main.js';
import type { LocalServer } from '../server.js';
import { checkOwnership, checkReachable, explainNavigationError, explainNetworkError, launchBrowser, pageStatusOf } from './browser.js';
import { browserCheck, explainFailure, retryResult } from './case-runner.js';
import { qaInputSeed, readQaConfig, seedForRun } from './config.js';
import { boundaryValueFor, flowTargets, flowsRunner, refusalOf, valueFor, wrongFormatOf, type FormField } from './flows-runner.js';
import { matchesFlowPage } from './flow-pages.js';
import { formatMarkdown, mergeFlowReport, newRunId, runQa } from './index.js';
import { createLiveQa, createProjectStore, readRunRequest } from './live.js';
import { parseTestOutput, runCommand, STOP_GRACE_MS } from './tests-runner.js';
import type { QaContext } from './types.js';
import { isLocalUrl, walkTargets } from './walk-runner.js';

const fixture = fileURLToPath(new URL('../../../../packages/core/fixtures/shop-app', import.meta.url));
const workerUrl = new URL('../../../../packages/node/dist/worker.js', import.meta.url);

it('keeps the original evidence and only confirms a failure when the retry reproduces it', () => {
  const first: QaCheck = {
    id: 'flow:demo:reach', title: 'Open the page', status: 'failed', trace: 'run-20261213-120000/first.zip',
    steps: [{ kind: 'open', label: 'Open the page', status: 'failed', reason: 'The page returned HTTP 500.', http: { method: 'GET', url: 'http://localhost:3000/', status: 500 } }],
  };
  expect(retryResult(first, first)).toMatchObject({ status: 'failed', retryStatus: 'failed', trace: first.trace });
  expect(retryResult(first, { ...first, status: 'passed' })).toMatchObject({ status: 'flaky', retryStatus: 'passed', trace: first.trace });
  expect(retryResult(first, { ...first, steps: [{ kind: 'find', label: 'Find the button', status: 'failed' }] })).toMatchObject({ status: 'warning', retryStatus: 'failed', steps: [{ status: 'warning', reason: 'The page returned HTTP 500.' }] });
  expect(retryResult(first, { ...first, status: 'skipped' })).toMatchObject({ status: 'warning', retryStatus: 'skipped' });
  expect(retryResult(first)).toMatchObject({ status: 'warning', trace: first.trace });
});

function project(testScript?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'codedna-qa-'));
  cpSync(fixture, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...manifest, scripts: testScript ? { test: testScript } : {} }));
  return dir;
}


/** No app is running on localhost in tests, whatever runs on this machine. */
const offline = (async () => {
  throw new TypeError('fetch failed');
}) as unknown as typeof fetch;

async function run(argv: string[], confirm: boolean, extra: Partial<Io> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const code = await main(argv, {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    cwd: process.cwd(),
    workerUrl,
    confirm: async (question) => {
      asked.push(question);
      return confirm;
    },
    env: {},
    fetch: offline,
    ...extra,
  });
  return { code, out: out.join('\n'), err: err.join('\n'), asked };
}

const feature = (title: string, first: string, extra: Partial<Feature> = {}) => ({ id: title, title, entryKind: 'event-handler', page: '/', steps: [{ id: 's0', title: first, stage: 'click' }], effects: [], branches: [], ...extra }) as unknown as Feature;
const field = (extra: Partial<FormField>): FormField => ({ index: 0, tag: 'input', type: 'text', name: '', label: '', required: false, ...extra });

describe('live flow checks', () => {
  it('opens a visible browser when requested', async () => {
    const launch = vi.fn<(options: LaunchOptions) => Promise<Browser>>(async () => ({}) as Browser);
    await launchBrowser(launch, false);
    expect(launch).toHaveBeenCalledWith({ channel: 'chrome', headless: false });
  });

  it('accepts the visible browser option only for local flow runs', async () => {
    const bundle = { features: [] } as unknown as RepoBundle;
    const request = { url: 'http://localhost:3000', mode: 'full', showBrowser: true, discoverPages: true };
    expect(readRunRequest(request, bundle)).toEqual(request);
    expect(readRunRequest({ ...request, kind: 'journeys' }, bundle)).toMatch(/single-feature/);
    expect(await createLiveQa({ root: '.', bundle, version: 'test' }).start({ ...request, url: 'https://example.com' })).toMatch(/localhost/);
  });

  it('includes all explicitly queued flows even above the default discovery limit', () => {
    const flows = Array.from({ length: 72 }, (_, index) => feature(`Flow ${index}`, 'Click it'));
    expect(flowTargets(flows)).toHaveLength(60);
    expect(flowTargets(flows, flows.map((item) => item.id))).toEqual(flows);
  });

  it('matches real route segments and respects required and optional catch-alls', () => {
    expect(matchesFlowPage('/r/[repo]/qa', '/r/snackshop/qa')).toBe(true);
    expect(matchesFlowPage('/r/[repo]/qa', '/r/snackshop/qa/run')).toBe(false);
    expect(matchesFlowPage('/r/[repo]', '/r/[repo]')).toBe(false);
    expect(matchesFlowPage('/file/[...path]', '/file')).toBe(false);
    expect(matchesFlowPage('/file/[...path]', '/file/src/app.tsx')).toBe(true);
    expect(matchesFlowPage('/file/[[...path]]', '/file')).toBe(true);
  });
});

describe('reading test output', () => {
  it('reads Vitest, Jest, Mocha and node:test summaries', () => {
    expect(parseTestOutput(' Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 10 passed (12)\n FAIL  src/a.test.ts > adds')).toEqual({ passed: 10, failed: 2, skipped: 0, failures: ['src/a.test.ts > adds'] });
    expect(parseTestOutput('Tests:       1 failed, 3 skipped, 9 passed, 13 total')).toMatchObject({ passed: 9, failed: 1, skipped: 3 });
    expect(parseTestOutput('  12 passing (40ms)\n  1 failing\n')).toMatchObject({ passed: 12, failed: 1 });
    expect(parseTestOutput('# tests 4\n# pass 3\n# fail 1\nnot ok 2 - divides')).toMatchObject({ passed: 3, failed: 1, failures: ['divides'] });
    expect(parseTestOutput('\u001b[32mTests  5 passed (5)\u001b[39m')).toMatchObject({ passed: 5, failed: 0 });
    expect(parseTestOutput('done')).toBeUndefined();
  });

  it('reads a summary where every test was skipped', () => {
    expect(parseTestOutput('      Tests  3 skipped (3)')).toMatchObject({ passed: 0, failed: 0, skipped: 3 });
  });
});

describe('running test commands', () => {
  // A test script whose own child keeps running (and holding the output pipes) after the time limit.
  function hanging() {
    const dir = mkdtempSync(join(tmpdir(), 'codedna-hang-'));
    writeFileSync(
      join(dir, 'hang.js'),
      `const { spawn } = require('child_process');
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
require('fs').writeFileSync(${JSON.stringify(join(dir, 'pid.txt'))}, String(child.pid));
console.log('started');
setTimeout(() => {}, 60000);`,
    );
    return dir;
  }
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = async (pid: number) => {
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    return !alive(pid);
  };

  it('stops a run that goes past its time limit, with everything it started', async () => {
    const dir = hanging();
    try {
      const started = Date.now();
      const result = await runCommand('node', ['hang.js'], dir, 1_500);
      expect(result.timedOut).toBe(true);
      expect(result.stopped).toBeUndefined();
      expect(result.output).toContain('started');
      expect(Date.now() - started).toBeLessThan(1_500 + STOP_GRACE_MS + 3_000);
      expect(await gone(Number(readFileSync(join(dir, 'pid.txt'), 'utf8')))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('stops at once when the person stops the run', async () => {
    const dir = hanging();
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 1_000);
      const result = await runCommand('node', ['hang.js'], dir, 60_000, controller.signal);
      expect(result).toMatchObject({ stopped: true, timedOut: false });
      expect(await gone(Number(readFileSync(join(dir, 'pid.txt'), 'utf8')))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('QA safety and planning', () => {
  it('only visits addresses on this computer', () => {
    expect(isLocalUrl('http://localhost:3000')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:5173/app')).toBe(true);
    expect(isLocalUrl('https://example.com')).toBe(false);
    expect(isLocalUrl('http://localhost.evil.com')).toBe(false);
    expect(isLocalUrl('http://user:pw@localhost:3000')).toBe(false);
    expect(isLocalUrl('file:///etc/passwd')).toBe(false);
  });

  it('reads the trigger from the first step and never acts on destructive flows', () => {
    expect(qaTriggerOf(feature('Place order', 'You press “Place order”'))).toEqual({ verb: 'press', label: 'Place order', role: 'button' });
    expect(qaTriggerOf(feature('Open checkout', 'You click “Go to checkout”', { entryKind: 'link' }))).toMatchObject({ role: 'link' });
    expect(qaTriggerOf(feature('Load', 'Runs when the page opens'))).toBeUndefined();
    expect(isDestructiveFlow({ title: 'Delete a product' })).toBe(true);
    expect(isDestructiveFlow({ title: 'Save to favorites' })).toBe(false);
    expect(isDestructiveFlow({ title: 'Open “Go to checkout”', entryKind: 'link' })).toBe(false);
    expect(isDestructiveFlow({ title: 'Checkout', entryKind: 'form-action' })).toBe(true);
  });

  it('plans form cases from the code, with what should happen', () => {
    const plan = qaPlanFor(
      feature('Place order', 'You press “Place order”', {
        entryKind: 'form-action',
        page: '/checkout',
        effects: [{ kind: 'redirect', label: 'redirects to /orders/${…}' }, { kind: 'db-write', label: 'writes order' }] as Feature['effects'],
        branches: [{ condition: 'if (!parsed.success)' }] as Feature['branches'],
      }),
    );
    expect(plan.shape).toBe('form');
    expect(plan.cases.map((item) => item.kind)).toEqual(['reach', 'happy-path', 'empty', 'wrong-format', 'boundary', 'too-long', 'emoji-unicode', 'double-submit', 'duplicate']);
    expect(plan.expectations).toMatchObject({ sendsData: true, destinations: ['/orders/*'] });
    expect(plan.cases.find((item) => item.kind === 'empty')?.expected).toContain('“!parsed.success”');
    expect(qaPlanFor(feature('Show order', 'You click “Show”', { page: '/orders/[id]' })).unavailable).toContain('needs a value');
  });

  it('opens only pages it can fill in by itself', () => {
    expect(walkTargets([feature('A', 'You click “A”', { page: '/orders' }), feature('B', 'You click “B”', { page: '/orders/[id]' }), feature('C', 'x', { page: '/api/x', entryKind: 'route-handler' })])).toEqual(['/orders']);
  });

  it('types made-up test data shaped by each field', () => {
    expect(valueFor(field({ type: 'email' }), 'happy-path', 3)).toBe('qa+3@example.test');
    expect(valueFor(field({ type: 'password' }), 'happy-path', 1)).toBe('Qa-Test-1234!');
    expect(valueFor(field({ maxLength: 4, label: 'Code' }), 'happy-path', 1)).toBe('QA t');
    expect(valueFor(field({ type: 'text' }), 'too-long', 1)).toHaveLength(5_000);
    expect(valueFor(field({ type: 'email' }), 'wrong-format', 1)).toBe('not-an-email-1');
    expect(valueFor(field({ label: 'Full name' }), 'wrong-format', 1)).toBe('QA Tester');
    expect(wrongFormatOf(field({ label: 'Coupon' }))).toBeUndefined();
    expect(valueFor(field({}), 'empty', 1)).toBe('');
  });

  it('steps just past the code’s own limits, and the field’s when the code sets none', () => {
    const field = (name: string, extra: Partial<FormField> = {}): FormField => ({ index: 0, tag: 'input', type: 'text', name, label: '', required: false, ...extra });
    const code = { path: 'lib/validation.ts', startLine: 3, endLine: 3, highlightLine: 3 };
    const rules = [
      { field: 'password', kind: 'min-length' as const, value: 8, source: 'password: z.string().min(8)', code },
      { field: 'quantity', kind: 'min' as const, value: 1, source: 'quantity: z.number().min(1)', code },
    ];
    expect(boundaryValueFor(field('password'), rules)).toEqual({ value: 'xxxxxxx', because: 'the code says “password” needs at least 8 characters' });
    expect(boundaryValueFor(field('quantity', { type: 'number' }), rules)?.value).toBe('0');
    expect(boundaryValueFor(field('age', { max: '120' }), rules)).toEqual({ value: '121', because: '“age” has a maximum of 120' });
    expect(boundaryValueFor(field('coupon'), rules)).toBeUndefined();
  });

  it('names runs so they sort by time', () => {
    expect(newRunId(new Date('2026-11-07T15:30:12Z'))).toBe('run-20261107-153012');
  });

  it('fills in a deployed site only when it publishes the ownership file', async () => {
    const site = (status: number, body: string, url = 'https://shop.example/.well-known/codedna.txt') => (async () => ({ ok: status < 400, status, url, text: async () => body })) as unknown as typeof fetch;
    expect(await checkOwnership('https://shop.example', {}, site(200, '# QA\ncodedna: allow-testing\n'))).toBe(true);
    expect(await checkOwnership('https://shop.example', {}, site(404, ''))).toContain('answered 404');
    expect(await checkOwnership('https://shop.example', {}, site(200, 'hello'))).toContain('doesn’t contain “codedna: allow-testing”');
    expect(await checkOwnership('https://shop.example', {}, site(200, 'codedna: allow-testing', 'https://other.example/x'))).toContain('another site');
    const localRedirect = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/qa-policy' } }))
      .mockResolvedValueOnce(new Response('codedna: allow-testing'));
    expect(await checkOwnership('https://shop.example', { 'x-test-preview': 'sample' }, localRedirect)).toBe(true);
    expect(localRedirect.mock.calls.map(([url, options]) => [new URL(String(url)).pathname, options?.redirect])).toEqual([
      ['/.well-known/codedna.txt', 'manual'], ['/qa-policy', 'manual'],
    ]);
  });
});

/** A local port with nothing listening on it. */
async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

describe('explaining failures', () => {
  it('gives a short reason and fix hint while keeping browser errors in Details', () => {
    const detail = 'The page crashed: TypeError: brokenHandler is not a function';
    const step = explainFailure({ kind: 'result', label: 'See the result', status: 'failed', detail });
    expect(step).toMatchObject({ reason: 'The page threw an error during the check.', evidence: [detail] });
    expect(step.fixHint?.split(/\s+/).length).toBeLessThanOrEqual(20);
    expect(explainFailure({ kind: 'server', label: 'Server answers', status: 'failed', http: { method: 'POST', url: '/api/note', status: 500 } }).reason).toBe('The request returned HTTP 500.');
  });
  const failure = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

  it('says in plain words why the app couldn’t be reached', async () => {
    expect(explainNetworkError(failure('ECONNREFUSED'), 'http://localhost:3000')).toContain('Nothing is answering at http://localhost:3000. Start your app');
    expect(explainNetworkError(failure('ENOTFOUND'), 'https://shpo.example')).toContain('shpo.example couldn’t be found');
    expect(explainNetworkError(Object.assign(new Error('x'), { name: 'TimeoutError' }), 'https://a.example')).toContain('didn’t answer in time');
    expect(explainNetworkError(failure('CERT_HAS_EXPIRED'), 'https://a.example')).toContain('certificate');
    const port = await closedPort();
    expect(await checkReachable(`http://127.0.0.1:${port}`)).toContain('Nothing is answering');
  });

  it('turns browser navigation errors and page statuses into advice', () => {
    expect(explainNavigationError('page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:1/\nCall log:','http://localhost:1/')).toContain('Nothing is answering');
    expect(explainNavigationError('page.goto: Timeout 20000ms exceeded.', 'http://localhost:1/x')).toContain('within 20 seconds');
    expect(explainNavigationError('page.goto: net::ERR_SOMETHING_NEW', 'u')).toBe('It didn’t open: page.goto: net::ERR_SOMETHING_NEW');
    expect(pageStatusOf(401)).toMatchObject({ status: 'warning', detail: expect.stringContaining('sign in') });
    expect(pageStatusOf(403).status).toBe('warning');
    expect(pageStatusOf(404)).toMatchObject({ status: 'failed', detail: expect.stringContaining('wasn’t found') });
    expect(pageStatusOf(503).detail).toContain('server failed');
  });

  it('says why an installed browser wouldn’t start, not only that none was found', async () => {
    const missing = async () => {
      throw new Error("browserType.launch: Chromium distribution 'chrome' is not found at C:/x");
    };
    await expect(launchBrowser(missing)).rejects.toThrow(/^No browser found that CodeDNA could start\. .*then try again\.$/);
    let tries = 0;
    const broken = async () => {
      if (tries++ === 0) throw new Error('browserType.launch: Browser closed.\n==== logs ====\nmissing libnss3.so');
      throw new Error("browserType.launch: Executable doesn't exist at /x");
    };
    await expect(launchBrowser(broken)).rejects.toThrow(/What happened: Chrome: Browser closed\.$/);
  });
});

describe('repeatable QA settings', () => {
  it('uses a repeatable seed and distinct case and retry identities', () => {
    const runSeed = seedForRun('run-20261213-123456');
    expect(seedForRun('run-20261213-123456')).toBe(runSeed);
    expect(seedForRun('run-20261213-123457')).not.toBe(runSeed);
    const first = qaInputSeed({ runSeed }, 'flow:order:empty');
    expect(qaInputSeed({ runSeed }, 'flow:order:empty', 0)).toBe(first);
    expect(qaInputSeed({ runSeed }, 'flow:order:empty', 1)).not.toBe(first);
    expect(qaInputSeed({ runSeed }, 'flow:order:happy-path')).not.toBe(first);
    expect(qaInputSeed({ runSeed, resetBeforeRetry: true }, 'flow:order:empty', 1)).toBe(first);
  });

  it('runs configured hooks only after consent in a local full terminal run', async () => {
    const root = project();
    const file = join(root, 'codedna.config.json');
    const logPath = join(root, 'hooks.txt');
    try {
      writeFileSync(file, '{ "runSeed": -5 }');
      await expect(readQaConfig(root)).rejects.toThrow('needs a whole number');
      const clock = '2030-01-15T10:00:00.000Z';
      writeFileSync(file, JSON.stringify({ reset: 'node hook.cjs reset', seed: 'node hook.cjs seed', runSeed: 3, clock }));
      writeFileSync(join(root, 'hook.cjs'), "require('node:fs').appendFileSync('hooks.txt', [process.argv[2],process.env.CODEDNA_QA_RUN_SEED,process.env.CODEDNA_QA_CLOCK].join(' ')+'\\n');");
      const context = { root, bundle: { id: 'test', name: 'test' } as RepoBundle, target: 'local' as const, appUrl: 'http://127.0.0.1:3000', interact: true, runId: 'run-20261213-120000', timeoutMs: 5000, log: vi.fn() };
      const runner = {
        id: 'flows', title: 'Flows', unavailable: async () => undefined, plan: async () => [],
        run: async (run: QaContext) => {
          if (run.prepareFlow) expect(run.resetBeforeRetry).toBe(true);
          await run.prepareFlow?.();
          return { runner: 'flows', title: 'Flows', status: 'passed' as const, checks: [], startedAt: '', durationMs: 0 };
        },
      };
      const options = { context, runners: [runner], version: 'test', reach: async () => true as const };
      expect((await runQa({ ...options, allowHooks: true, confirm: async () => false })).kind).toBe('declined');
      await runQa({ ...options, allowHooks: true, context: { ...context, interact: false }, confirm: async () => true });
      await runQa({ ...options, confirm: async () => true });
      expect(existsSync(logPath)).toBe(false);
      const result = await runQa({ ...options, allowHooks: true, confirm: async () => true });
      expect(result).toMatchObject({ kind: 'done', report: { runSeed: 3, clock } });
      expect(readFileSync(logPath, 'utf8').trim().split('\n')).toEqual([`reset 3 ${clock}`, `seed 3 ${clock}`, `reset 3 ${clock}`, `seed 3 ${clock}`]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('reports', () => {
  it('explains why good test data was refused, instead of calling it a pass', () => {
    expect(refusalOf([{ status: 401 }], 0)).toContain('needs you to be signed in');
    expect(refusalOf([{ status: 403 }], 0)).toContain('isn’t allowed');
    expect(refusalOf([{ status: 422 }], 0)).toContain('refused the test data (422)');
    expect(refusalOf([{}], 1)).toContain('no answer came back');
  });

  const report = (checks: QaCheck[]): QaReport => ({ version: 1, repoId: 'r', repoName: 'Shop', createdAt: '2026-11-08T00:00:00Z', tool: { name: 'codedna', version: '0' }, appUrl: 'https://shop.example', mode: 'look', suites: [{ runner: 'flows', title: 'Flows', status: 'passed', checks, startedAt: '', durationMs: 0 }] });
  const check = (featureId: string, status: QaCheck['status'], extra: Partial<QaCheck> = {}): QaCheck => ({ id: `flow:${featureId}:reach`, title: `${featureId} — It can be reached`, status, featureId, ...extra });

  it('folds a one-flow run into the last report, keeping the other flows', () => {
    const merged = mergeFlowReport(report([check('a', 'passed'), check('b', 'passed')]), report([check('b', 'failed')]), ['b']);
    expect(merged.suites[0]!.checks.map((item) => [item.featureId, item.status])).toEqual([
      ['a', 'passed'],
      ['b', 'failed'],
    ]);
    expect(merged.suites[0]!.status).toBe('failed');
    // A full run replaces everything.
    expect(mergeFlowReport(report([check('a', 'passed')]), report([check('b', 'passed')])).suites[0]!.checks).toHaveLength(1);
  });

  it('writes a Markdown summary with the step each flow broke at', () => {
    const steps = [
      { kind: 'open' as const, label: 'Open /checkout', status: 'passed' as const },
      { kind: 'server' as const, label: 'Server answers', status: 'failed' as const, detail: 'The server answered with an error: 500 POST /order | x' },
    ];
    const text = formatMarkdown(report([check('a', 'failed', { steps, page: '/checkout' }), check('b', 'passed')]), { features: [] } as never, 'https://github.com/acme/shop/actions/runs/1');
    expect(text).toContain('## ❌ CodeDNA QA — Shop');
    expect(text).toContain('(looked only, sent nothing)');
    expect(text).toContain('| a — It can be reached <br><sub>/checkout</sub> | Server answers | The server answered with an error: 500 POST /order \\| x |');
    expect(text).toContain('<summary>Passed (1)</summary>');
    expect(text).toContain('[this run](https://github.com/acme/shop/actions/runs/1)');
  });

  it('never shows a run where nothing ran as a pass', () => {
    const text = formatMarkdown(report([check('a', 'skipped', { detail: 'Skipped: the run was stopped.' }), check('b', 'skipped', { detail: 'Skipped: the run was stopped.' })]), { features: [] } as never);
    expect(text).toContain('## ⏭️ CodeDNA QA — Shop');
    expect(text).toContain('Nothing was actually checked');
    expect(text).not.toContain('✅');
  });
});

describe('codedna qa', () => {
  it('shows the plan and runs nothing when the answer is no', async () => {
    const dir = project('node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'yes\')"');
    try {
      const result = await run(['qa', dir], false);
      expect(result.out).toContain('CodeDNA will:');
      expect(result.out).toContain('runs your project’s code');
      expect(result.asked).toEqual(['Go ahead?']);
      expect(result.out).toContain('Nothing ran.');
      expect(existsSync(join(dir, 'ran.txt'))).toBe(false);
      expect(existsSync(join(dir, '.codedna'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('runs the tests after a yes and saves a report the Quality page can read', async () => {
    const dir = project('node -e "console.log(\'Tests  1 failed | 4 passed (5)\'); process.exit(1)"');
    try {
      const result = await run(['qa', dir], true);
      expect(result.code).toBe(1);
      expect(result.out).toContain('1 test failed');
      expect(result.out).toContain('Pages: Give your running app’s address with --url');
      const saved = validateQaReport(JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')));
      expect('report' in saved).toBe(true);
      const report = (saved as { report: QaReport }).report;
      expect(report.repoId).toBe('local-snackshop');
      expect(report.runId).toMatch(/^run-\d{8}-\d{6}$/);
      expect(readFileSync(join(dir, '.codedna', '.gitignore'), 'utf8')).toBe('*\n');
      expect(report.suites.map((suite) => [suite.runner, suite.status])).toEqual([
        ['tests', 'failed'],
        ['walk', 'skipped'],
        ['journeys', 'skipped'],
        ['flows', 'skipped'],
        ['explore', 'skipped'],
      ]);
      expect(report.suites[0]!.checks[0]).toMatchObject({ status: 'failed', detail: '4 passed, 1 failed.' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('fails the run when every test was skipped or none were found, instead of passing it', async () => {
    for (const output of ['Tests  3 skipped (3)', 'No test files found']) {
      const dir = project(`node -e "console.log('${output}')"`);
      try {
        const result = await run(['qa', dir, '--only', 'tests'], true);
        expect(result.code, result.out + result.err).toBe(1);
        expect(result.out).toMatch(/not run: (All 3 tests were skipped|The test script found no tests)/);
        expect(result.out).toContain('None of its 1 checks ran.');
        expect(result.err).toContain('Nothing was actually checked');
        const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
        expect(report.suites[0]).toMatchObject({ runner: 'tests', status: 'skipped' });
        expect(report.suites[0]!.checks[0]!.status).toBe('skipped');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it('says what is missing when there is nothing to check', async () => {
    const dir = project();
    try {
      const result = await run(['qa', dir], true);
      expect(result.code).toBe(1);
      expect(result.err).toContain('no test script');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('refuses plain-http internet addresses, --for-real with no app running, and unagreed deployed sites', async () => {
    expect((await run(['qa', fixture, '--url', 'http://example.com'], true)).err).toContain('must use https');
    expect((await run(['test', fixture, '--for-real'], true)).err).toContain('“--for-real” needs your app running');
    // A full run on an address CodeDNA found by itself always asks first, even with --yes.
    const found = (async (url: string) => {
      if (url !== 'http://localhost:3000') throw new TypeError('fetch failed');
      return new Response('ok');
    }) as unknown as typeof fetch;
    const careful = await run(['test', fixture, '--for-real', '--yes', '--only', 'flows'], false, { fetch: found });
    expect(careful.asked).toEqual(['This fills in forms and presses buttons on http://localhost:3000 with test data. Go ahead?']);
    expect(careful.out).toContain('Nothing ran.');
    // The old flag still works the same.
    expect((await run(['qa', fixture, '--interact'], true)).err).toContain('“--for-real” needs your app running');
    const notFound = (async () => ({ ok: false, status: 404, url: 'https://shop.example/.well-known/codedna.txt', text: async () => '' })) as unknown as typeof fetch;
    const denied = await run(['qa', fixture, '--url', 'https://shop.example', '--interact', '--only', 'flows'], true, { fetch: notFound });
    expect(denied.code).toBe(1);
    expect(denied.err).toContain('Nothing ran.');
    expect(denied.err).toContain('codedna: allow-testing');
    expect(denied.asked).toEqual([]);
  }, 60_000);

  it('says once, plainly, that nothing is answering at the address, without starting a browser', async () => {
    const dir = project();
    try {
      const address = `http://127.0.0.1:${await closedPort()}`;
      const result = await run(['qa', dir, '--url', address, '--only', 'walk,flows'], true);
      expect(result.code).toBe(1);
      expect(result.out).toContain(`Nothing is answering at ${address}`);
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      expect(report.suites.map((suite) => [suite.runner, suite.status, suite.checks.map((check) => check.title)])).toEqual([
        ['walk', 'failed', ['The app answers']],
        ['flows', 'failed', ['The app answers']],
      ]);
      expect(existsSync(join(dir, '.codedna', 'qa', report.runId!))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('checks its options', async () => {
    expect((await run(['qa', fixture, '--only', 'walk,nope'], true)).err).toContain('a list like walk,flows');
    expect((await run(['qa', fixture, '--header', 'cookie: a=1'], true)).err).toContain('takes one header');
    expect((await run(['qa', fixture, '--github', 'not a repo'], true)).err).toContain('owner/name');
    expect((await run(['analyze', fixture, '--header', 'x: y'], true)).err).toContain('go with “codedna test”');
    expect((await run(['test', fixture, '--no-test'], true)).err).toContain('“--no-test” goes with plain “codedna”');
  });
});

describe('codedna ci', () => {
  it('adds the GitHub Actions workflow once, and replaces it only with --force', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codedna-ci-'));
    try {
      const first = await run(['ci', dir], true);
      expect(first.code).toBe(0);
      const workflow = readFileSync(join(dir, '.github', 'workflows', 'codedna-qa.yml'), 'utf8');
      expect(workflow).toContain('deployment_status:');
      expect(workflow).toContain('--only journeys,flows --yes --github "$GITHUB_REPOSITORY"');
      expect(workflow).toContain('include-hidden-files: true');
      expect((await run(['ci', dir], true)).err).toContain('Add --force');
      expect((await run(['ci', dir, '--force'], true)).code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * A stand-in for the learner's running app, with planted bugs: the order form accepts empty data
 * without a message, and crashes on very long text. /orders is broken.
 */
describe('running flows on a real browser', () => {
  let server: Server;
  let url = '';
  let stayOnCheckout = false;
  const posts: string[] = [];
  const html = (body: string) => `<!doctype html><title>Shop</title>${body}`;
  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = (request.url ?? '/').split('?')[0]!;
      if (request.method === 'POST') {
        let body = '';
        request.on('data', (chunk) => (body += chunk));
        request.on('end', () => {
          posts.push(`${path} ${body.length}`);
          if (path === '/test-save') return void response.writeHead(303, { Location: '/work/demo/thanks' }).end();
          if (path === '/api/coupons') return void response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
          // Saving favorites needs a session this stand-in never has.
          if (path === '/api/favorites') return void response.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"sign in"}');
          if (body.length > 1000) return void response.writeHead(500).end('boom');
          if (/coupon=QA/.test(body)) {
            if (stayOnCheckout) return void response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
            return void response.writeHead(303, { Location: '/orders/123' }).end();
          }
          response.writeHead(200, { 'Content-Type': 'text/html' }).end(html('<p>Thanks!</p>'));
        });
        return;
      }
      const pages: Record<string, string> = {
        '/': '<a href="/checkout">Go to checkout</a><button onclick="fetch(\'/api/favorites\',{method:\'POST\'})">Save to favorites</button><input aria-label="Search snacks"><a href="/work/demo">Project</a>',
        '/checkout': `<form method="post" action="/order"${stayOnCheckout ? ' onsubmit="event.preventDefault(); fetch(this.action, { method: this.method, body: new URLSearchParams(new FormData(this)) });"' : ''}><label>Coupon code <input name="coupon"></label><button type="button" onclick="fetch('/api/coupons',{method:'POST'})">Apply coupon</button><button type="submit">Place order</button></form>`,
        '/orders/123': '<h1>Order 123</h1>',
        '/work/demo': '<a href="/work/demo/edit">Edit project</a>',
        '/work/demo/edit': '<form method="post" action="/test-save"><label>Project name <input name="title" required></label><button>Save project</button></form>',
        '/work/demo/thanks': '<p>Project saved.</p>',
        '/wrong-page': '<h1>Different app</h1>',
      };
      const body = pages[path];
      if (!body) return void response.writeHead(500, { 'Content-Type': 'text/html' }).end('<p>Server error</p>');
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(html(body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    url = `http://localhost:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('retries a failed case with fresh storage, fixes the browser date, and keeps the original trace', async ({ skip }) => {
    const browser = await launchBrowser().catch((error: Error) => error);
    if (browser instanceof Error && /No browser found/.test(browser.message)) return skip();
    if (browser instanceof Error) throw browser;
    const root = project();
    const clock = new Date('2030-01-15T10:00:00Z');
    const context = { root, bundle: { features: [] } as unknown as RepoBundle, appUrl: url, target: 'local' as const, clock, interact: false, runId: 'run-20261213-120000', timeoutMs: 30000, log: vi.fn() };
    const base = { id: 'fixture', title: 'Open the fixture' };
    const seen: string[] = [];
    try {
      const result = await browserCheck(browser, context, {
        base,
        file: 'fixture',
        run: async ({ page, number }) => {
          await page.goto(url);
          const observation = await page.evaluate(() => {
            const previous = localStorage.getItem('attempt');
            localStorage.setItem('attempt', 'set');
            return `${previous ?? 'empty'} ${new Date().toISOString()}`;
          });
          seen.push(observation);
          const status = number ? 'passed' as const : 'failed' as const;
          return { ...base, status, steps: [{ status, kind: 'result', label: 'See the result', detail: 'The page crashed: fixture error' }] };
        },
      });
      expect(seen).toEqual([`empty ${clock.toISOString()}`, `empty ${clock.toISOString()}`]);
      expect(result).toMatchObject({ status: 'flaky', source: 'confirmed', retryStatus: 'passed', trace: `${context.runId}/fixture.zip`, steps: [{ status: 'flaky', reason: 'The page threw an error during the check.' }] });
      expect(readFileSync(join(root, '.codedna', 'qa', result.trace!)).subarray(0, 2).toString('ascii')).toBe('PK');
      const suspected = await browserCheck(browser, context, { base, file: 'suspicion', ai: true, run: async () => ({ ...base, status: 'failed' }) });
      expect(suspected).toMatchObject({ status: 'warning', source: 'ai' });
      expect(suspected.retryStatus).toBeUndefined();
      const passed = await browserCheck(browser, context, {
        base, file: 'before-sign-in', run: async ({ beforeSignIn }) => {
          await beforeSignIn();
          return { ...base, status: 'passed' };
        },
      });
      expect(passed.trace).toBeUndefined();
      expect(existsSync(join(root, '.codedna', 'qa', context.runId, 'before-sign-in.zip'))).toBe(false);
      const preview = await browserCheck(browser, { ...context, headers: { 'x-test-preview': 'sample' } }, {
        base, file: 'preview', run: async ({ page }) => {
          const response = await page.goto(url);
          return { ...base, status: response?.ok() ? 'passed' : 'failed' };
        },
      });
      expect(preview.status).toBe('passed');
      expect(preview.trace).toBeUndefined();
    } finally {
      await browser.close();
      rmSync(root, { recursive: true, force: true });
    }
  }, 45_000);

  it('runs each flow step by step, finds the planted bugs at the right step, and keeps screenshots', async ({ skip }) => {
    const dir = project();
    try {
      const result = await run(['qa', dir, '--url', url, '--interact', '--only', 'flows'], true);
      if (/No browser found/.test(result.out + result.err)) return skip(); // No browser on this machine.
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const checks = report.suites[0]!.checks;
      const check = (title: string) => checks.find((item) => item.title === title) as QaCheck;
      const failedStep = (item: QaCheck) => item.steps?.find((step) => step.status === 'failed')?.kind;

      // The normal run goes through every step and lands where the code says.
      const happy = check('Place order — Filled in properly');
      expect(happy.status, JSON.stringify(happy)).toBe('passed');
      expect(happy.steps?.map((step) => [step.kind, step.status])).toEqual([
        ['open', 'passed'],
        ['find', 'passed'],
        ['fill', 'passed'],
        ['press', 'passed'],
        ['request', 'passed'],
        ['server', 'passed'],
        ['result', 'passed'],
      ]);
      expect(happy.inputs).toEqual({ 'Coupon code': 'QA test' });
      expect(happy.steps?.find((step) => step.kind === 'request')?.featureStepId).toBeDefined();

      // Bug 1: empty data is accepted with no message — the result step fails.
      const empty = check('Place order — Sent empty');
      expect(empty.status).toBe('failed');
      expect(empty.retryStatus).toBe('failed');
      expect(failedStep(empty)).toBe('result');
      expect(empty.detail).toContain('accepted empty data');

      // Bug 2: very long text crashes the server — the server step fails.
      const long = check('Place order — Very long text');
      expect(long.status).toBe('failed');
      expect(failedStep(long)).toBe('server');

      // No field here has a format, so that case doesn't apply.
      expect(check('Place order — Wrong formats').status).toBe('skipped');
      // The code's rules are on quantity, which this form doesn't have: no limit to step past.
      expect(check('Place order — Just past the limits').status).toBe('skipped');
      // Bug 3: the code checks sign-in, but the stand-in app took the order signed out.
      const signedOut = check('Place order — Not signed in');
      expect(signedOut.status).toBe('failed');
      expect(signedOut.detail).toContain('without signing in');
      // The same details twice are both accepted with no message: worth a look.
      const twice = check('Place order — Same details again');
      expect(twice.status).toBe('warning');
      expect(twice.steps?.[2]).toMatchObject({ kind: 'press', label: 'Send the details a first time', status: 'passed' });
      // Emoji are handled; a click that calls the API passes; the link opens its page.
      expect(check('Place order — Emoji and other alphabets').status).toBe('passed');
      expect(check('Apply coupon — Clicking it works').status).toBe('passed');
      // A send the server refuses (401) is not a pass, and says what to do.
      const favorite = checks.find((item) => item.title.startsWith('Save to favorites — ') && item.caseKind === 'happy-path')!;
      expect(favorite.status, JSON.stringify(favorite)).toBe('warning');
      expect(favorite.detail).toContain('needs you to be signed in');
      expect(favorite.steps?.find((step) => step.kind === 'server')).toMatchObject({ status: 'warning', http: { status: 401 } });
      expect(check('Open “Go to checkout” — The link works').status).toBe('passed');
      // A broken page stops the flow at its first step.
      const broken = check('Export orders — It can be reached');
      expect(failedStep(broken)).toBe('open');
      expect(broken.steps?.find((step) => step.kind === 'find')?.status).toBe('skipped');

      // Every run case has a screenshot on disk, under the run's folder.
      expect(happy.screenshot).toMatch(new RegExp(`^${report.runId}/[a-z0-9-]+\\.jpg$`));
      expect(existsSync(join(dir, '.codedna', 'qa', happy.screenshot!))).toBe(true);
      expect(posts.some((post) => post.startsWith('/order '))).toBe(true);
      expect(result.code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('finds a concrete nested page, submits its form, and skips actions whose control is missing', async ({ skip }) => {
    const dir = project();
    try {
      const save = feature('Save project', 'You press “Save project”', {
        entryKind: 'form-action', page: '/work/[id]/edit', effects: [{ kind: 'redirect', label: 'redirects to /work/${…}/thanks' }],
      });
      const missing = feature('Missing button', 'You click “Missing button”', { page: '/wrong-page' });
      const bundle = { features: [save, missing] } as RepoBundle;
      const messages: string[] = [];
      const suite = await flowsRunner.run({ root: dir, bundle, appUrl: url, target: 'local', interact: true, discoverPages: true, runId: 'dynamic-test', timeoutMs: 35_000, signal: AbortSignal.timeout(55_000), log: (message) => messages.push(message) }).catch((error: Error) => error);
      if (suite instanceof Error && /No browser found/.test(suite.message)) return skip();
      if (suite instanceof Error) throw suite;
      expect(messages).toContain('  Found /work/demo/edit for /work/[id]/edit.');
      const happy = suite.checks.find((check) => check.featureId === save.id && check.caseKind === 'happy-path');
      expect(happy).toMatchObject({ page: '/work/demo/edit', status: 'passed', detail: 'It went on to /work/demo/thanks.' });
      expect(happy?.steps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'fill', status: 'passed' }), expect.objectContaining({ kind: 'press', status: 'passed' })]));
      expect(suite.checks.find((check) => check.featureId === missing.id && check.caseKind === 'happy-path')).toMatchObject({ status: 'skipped', detail: 'CodeDNA couldn’t reach the control for this flow.' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  it('flags checkout that answers 200 and stays on the form instead of showing the order', async ({ skip }) => {
    const dir = project();
    try {
      stayOnCheckout = true;
      const result = await run(['test', dir, '--url', url, '--for-real', '--only', 'flows'], true);
      if (/No browser found/.test(result.out + result.err)) return skip();
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const happy = report.suites[0]?.checks.find((item) => item.title === 'Place order — Filled in properly');
      expect(happy?.steps?.find((step) => step.kind === 'server')?.http?.status).toBe(200);
      expect(happy).toMatchObject({ status: 'warning', detail: expect.stringContaining('It stayed on /checkout.') });
    } finally {
      stayOnCheckout = false;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('without --interact only checks each flow can be reached, and sends nothing', async ({ skip }) => {
    const dir = project();
    const before = posts.length;
    try {
      const result = await run(['qa', dir, '--url', url, '--only', 'flows'], true);
      if (/No browser found/.test(result.out + result.err)) return skip();
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const checks = report.suites[0]!.checks;
      // It only looks: each flow is reached, and links are followed, but nothing is pressed or sent.
      expect(new Set(checks.map((item) => item.caseKind))).toEqual(new Set(['reach', 'happy-path']));
      expect(checks.filter((item) => item.caseKind === 'happy-path').map((item) => item.title)).toEqual(['Open “Go to checkout” — The link works']);
      expect(report.mode).toBe('look');
      expect(posts.length).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('runs one flow from the QA flows page through the local server, live, keeping the other results', async ({ skip }) => {
    const dir = project();
    let server: LocalServer | undefined;
    try {
      const learn = await run([dir, '--no-open', '--port', String(4700 + Math.floor(Math.random() * 200))], true, { loadUi: async () => (_request, response) => response.end('ui'), onServer: (started) => (server = started) });
      expect(learn.code).toBe(0);
      const base = server!.url;
      const id = /\/r\/([a-z0-9-]+)/.exec(learn.out)![1]!;
      const bundle = (await (await fetch(`${base}/api/local/bundle/${id}`)).json()) as { features: Feature[] };
      const placeOrder = bundle.features.find((item) => item.title === 'Place order')!;
      mkdirSync(join(dir, '.codedna'), { recursive: true });
      writeFileSync(join(dir, '.codedna', 'qa-report.json'), JSON.stringify({ version: 1, repoId: id, repoName: 'x', createdAt: '', tool: { name: 'codedna', version: '0' }, suites: [{ runner: 'flows', title: 'Flows', status: 'passed', startedAt: '', durationMs: 0, checks: [{ id: 'flow:other:reach', title: 'Other', status: 'passed', featureId: 'other' }] }] }));

      const body = JSON.stringify({ url, mode: 'full', featureIds: [placeOrder.id] });
      // Without the page's token, nothing starts.
      expect((await fetch(`${base}/api/local/qa-run/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status).toBe(403);
      const { token } = (await (await fetch(`${base}/api/local/qa-session/${id}`)).json()) as { token: string };
      const started = await fetch(`${base}/api/local/qa-run/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-codedna-token': token }, body });
      expect(started.status).toBe(202);
      let status = (await started.json()) as QaLiveRun;
      for (let i = 0; i < 240 && status.state === 'running'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        status = (await (await fetch(`${base}/api/local/qa-run/${id}`)).json()) as QaLiveRun;
      }
      if (status.state === 'failed' && /No browser found/.test(status.error ?? '')) return skip();
      expect(status.state, status.error).toBe('done');
      expect(status.checks.every((item) => item.featureId === placeOrder.id)).toBe(true);
      expect(status.checks.find((item) => item.caseKind === 'empty')?.status).toBe('failed');

      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const ids = report.suites[0]!.checks.map((item) => item.featureId);
      expect(ids).toContain('other');
      expect(ids).toContain(placeOrder.id);
      expect(report.mode).toBe('full');
    } finally {
      await server?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('stops a live run promptly, and counts the case it interrupted as not run', async ({ skip }) => {
    const dir = project();
    let server: LocalServer | undefined;
    try {
      const learn = await run([dir, '--no-open', '--port', String(4700 + Math.floor(Math.random() * 200))], true, { loadUi: async () => (_request, response) => response.end('ui'), onServer: (started) => (server = started) });
      const base = server!.url;
      const id = /\/r\/([a-z0-9-]+)/.exec(learn.out)![1]!;
      const bundle = (await (await fetch(`${base}/api/local/bundle/${id}`)).json()) as { features: Feature[] };
      const placeOrder = bundle.features.find((item) => item.title === 'Place order')!;
      const { token } = (await (await fetch(`${base}/api/local/qa-session/${id}`)).json()) as { token: string };
      const headers = { 'content-type': 'application/json', 'x-codedna-token': token };
      await fetch(`${base}/api/local/qa-run/${id}`, { method: 'POST', headers, body: JSON.stringify({ url, mode: 'full', featureIds: [placeOrder.id] }) });
      let status = (await (await fetch(`${base}/api/local/qa-run/${id}`)).json()) as QaLiveRun;
      // Stop while the second case is under way.
      for (let i = 0; i < 240 && status.state === 'running' && !status.checks.length; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        status = (await (await fetch(`${base}/api/local/qa-run/${id}`)).json()) as QaLiveRun;
      }
      if (status.state === 'failed' && /No browser found/.test(status.error ?? '')) return skip();
      expect(status.state).toBe('running');
      const ranBefore = status.checks.length;
      expect((await fetch(`${base}/api/local/qa-run/${id}/stop`, { method: 'POST', headers })).status).toBeLessThan(300);
      const stoppedAt = Date.now();
      while (status.state === 'running' && Date.now() - stoppedAt < 30_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        status = (await (await fetch(`${base}/api/local/qa-run/${id}`)).json()) as QaLiveRun;
      }
      expect(status.state, status.error).toBe('stopped');
      expect(Date.now() - stoppedAt).toBeLessThan(5_000);
      // Whatever came after the stop is "not run", never a failure caused by the browser closing.
      const after = status.checks.slice(ranBefore);
      expect(after.length).toBeGreaterThan(0);
      for (const check of after) expect(check.status, JSON.stringify(check)).toBe('skipped');
      expect(after[0]!.detail).toMatch(/stopped/);
    } finally {
      await server?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});

describe('pages on a real browser', () => {
  let server: Server;
  let url = '';
  beforeAll(async () => {
    // The home page opens; checkout is closed to visitors; nothing else exists.
    server = createServer((request, response) => {
      const path = (request.url ?? '/').split('?')[0]!;
      if (path === '/') return void response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Shop</title><p>Hi</p>');
      if (path === '/checkout') return void response.writeHead(403, { 'Content-Type': 'text/html' }).end('<p>Forbidden</p>');
      response.writeHead(404, { 'Content-Type': 'text/html' }).end('<p>Not found</p>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://localhost:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('tells a page closed to visitors (403) from one that is missing (404)', async ({ skip }) => {
    const dir = project();
    try {
      const result = await run(['qa', dir, '--url', url, '--only', 'walk'], true);
      if (/No browser found/.test(result.out + result.err)) return skip();
      const checks = (JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport).suites[0]!.checks;
      expect(checks.find((check) => check.page === '/')?.status).toBe('passed');
      expect(checks.find((check) => check.page === '/checkout')).toMatchObject({ status: 'warning', detail: expect.stringContaining('403') });
      const missing = checks.filter((check) => check.page !== '/' && check.page !== '/checkout');
      expect(missing.length, JSON.stringify(checks)).toBeGreaterThan(0);
      for (const check of missing) expect(check).toMatchObject({ status: 'failed', detail: expect.stringContaining('wasn’t found') });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});

describe('user journeys on a real browser', () => {
  let server: Server;
  let url = '';
  const posts: string[] = [];
  const html = (body: string) => `<!doctype html><title>Shop</title>${body}`;
  beforeAll(async () => {
    // Checkout needs a signed-in session; applying a coupon is broken on the server.
    server = createServer((request, response) => {
      const path = (request.url ?? '/').split('?')[0]!;
      const signedIn = /session=1/.test(request.headers.cookie ?? '');
      if (request.method === 'POST') {
        let body = '';
        request.on('data', (chunk) => (body += chunk));
        request.on('end', () => {
          posts.push(`${path} ${body}`);
          if (path === '/login') {
            if (/email=qa%40test\.dev/.test(body) && /password=secret/.test(body)) return void response.writeHead(303, { Location: '/', 'Set-Cookie': 'session=1; Path=/' }).end();
            return void response.writeHead(200, { 'Content-Type': 'text/html' }).end(html('<form method="post" action="/login"><p role="alert">Wrong password</p><input type="email" name="email"><input type="password" name="password"><button type="submit">Sign in</button></form>'));
          }
          if (path === '/api/coupons') {
            setTimeout(() => response.writeHead(500).end('boom'), 1_200);
            return;
          }
          if (path === '/api/favorites') return void response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
          if (/coupon=QA/.test(body)) return void response.writeHead(303, { Location: '/orders/123' }).end();
          response.writeHead(200, { 'Content-Type': 'text/html' }).end(html('<p>Thanks!</p>'));
        });
        return;
      }
      if ((path === '/checkout' || path.startsWith('/orders')) && !signedIn) return void response.writeHead(302, { Location: '/login' }).end();
      const pages: Record<string, string> = {
        '/': '<a href="/checkout">Go to checkout</a><button onclick="fetch(\'/api/favorites\',{method:\'POST\'})">Save to favorites</button><input aria-label="Search snacks">',
        '/login': '<form method="post" action="/login"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button type="submit">Sign in</button></form>',
        '/checkout': '<form method="post" action="/order"><label>Coupon code <input name="coupon"></label><button type="button" onclick="fetch(\'/api/coupons\',{method:\'POST\'})">Apply coupon</button><button type="submit">Place order</button></form>',
        '/orders/123': '<h1>Order 123</h1>',
      };
      const body = pages[path];
      if (!body) return void response.writeHead(500, { 'Content-Type': 'text/html' }).end('<p>Server error</p>');
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(html(body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    url = `http://localhost:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const account = { CODEDNA_QA_EMAIL: 'qa@test.dev', CODEDNA_QA_PASSWORD: 'secret' };

  it('runs each journey end to end, signs in when asked, and names the broken point with its HTTP answer', async ({ skip }) => {
    const dir = project();
    try {
      const result = await run(['qa', dir, '--url', url, '--interact', '--only', 'journeys'], true, { env: account });
      if (/No browser found/.test(result.out + result.err)) return skip();
      expect(result.out).toContain('Signs in as qa@test.dev');
      expect(result.out).not.toContain('secret');
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const suite = report.suites.find((item) => item.runner === 'journeys')!;
      const journey = (title: string) => suite.checks.find((item) => item.title === title) as QaCheck;

      // Home → “Go to checkout” → (sign in) → Place order → POST /order → its order page.
      const order = journey('Place order');
      expect(order.status, JSON.stringify(order.steps, null, 1)).toBe('passed');
      const ids = order.steps!.map((step) => step.nodeId);
      expect(ids.slice(0, 3)).toEqual(['0.open', '1.find', '1.press']);
      expect(ids).toContain('1.signin-fill');
      expect(order.steps!.find((step) => step.nodeId === '1.signin-result')?.detail).toContain('qa@test.dev');
      const sent = order.steps!.find((step) => step.nodeId === '2.request')!;
      expect(sent.http).toMatchObject({ method: 'POST', status: 303 });
      expect(order.steps!.at(-1)).toMatchObject({ nodeId: '2.result', status: 'passed' });
      expect(order.steps!.at(-1)!.detail).toContain('/orders/123');
      expect(existsSync(join(dir, '.codedna', 'qa', order.screenshot!))).toBe(true);

      // The slow coupon request answers 500: the server step owns the failure and keeps its HTTP status.
      const coupon = journey('Apply coupon');
      expect(coupon.status).toBe('failed');
      const broken = coupon.steps!.find((step) => step.status === 'failed')!;
      expect(broken).toMatchObject({ nodeId: '2.server', kind: 'server' });
      expect(broken.http).toMatchObject({ method: 'POST', status: 500 });
      expect(broken.http?.durationMs).toBeGreaterThanOrEqual(1_000);
      expect(broken.screenshot).toBeDefined();
      expect(coupon.steps!.find((step) => step.nodeId === '2.result')?.status).toBe('skipped');
      // The report never holds the password.
      expect(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')).not.toContain('secret');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('says to check the test account when its password is wrong, and never writes the password down', async ({ skip }) => {
    const dir = project();
    try {
      const result = await run(['qa', dir, '--url', url, '--interact', '--only', 'journeys'], true, { env: { CODEDNA_QA_EMAIL: 'qa@test.dev', CODEDNA_QA_PASSWORD: 'not-the-Pa55word' } });
      if (/No browser found/.test(result.out + result.err)) return skip();
      const saved = readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8');
      const order = (JSON.parse(saved) as QaReport).suites[0]!.checks.find((item) => item.title === 'Place order')!;
      expect(order.status).toBe('failed');
      expect(order.detail).toContain('Wrong password');
      expect(order.detail).toContain('Check the test account’s email and password');
      expect(saved).not.toContain('not-the-Pa55word');
      expect(result.out + result.err).not.toContain('not-the-Pa55word');
      expect(result.code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('looking only, it stops at sign-in without an account and sends nothing', async ({ skip }) => {
    const dir = project();
    const before = posts.length;
    try {
      const result = await run(['qa', dir, '--url', url, '--only', 'journeys'], true);
      if (/No browser found/.test(result.out + result.err)) return skip();
      const report = JSON.parse(readFileSync(join(dir, '.codedna', 'qa-report.json'), 'utf8')) as QaReport;
      const order = report.suites[0]!.checks.find((item) => item.title === 'Place order')!;
      expect(order.status).toBe('warning');
      expect(order.detail).toContain('needs you to sign in');
      expect(posts.length).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);

  it('keeps journey edits in codedna.journeys.json and the test account out of git, without sending the password back', async () => {
    const dir = project();
    try {
      const learn = await run(['analyze', dir, '--json'], true);
      const analysis = JSON.parse(learn.out) as { features: Feature[] };
      const store = createProjectStore(dir, { features: analysis.features } as unknown as RepoBundle);
      const original = buildJourneys(analysis.features);
      const placeOrder = original.find((item) => item.title === 'Place order')!;
      expect(await store.saveJourneys({ version: 1, journeys: [{ ...placeOrder, steps: [{ kind: 'feature', featureKey: 'nope' }] }] })).toMatch(/doesn’t have/);
      expect(await store.saveJourneys({ version: 1, journeys: [{ ...placeOrder, title: 'Buy snacks' }] })).toBeUndefined();
      expect(JSON.parse(readFileSync(join(dir, JOURNEYS_FILE), 'utf8')).journeys[0].title).toBe('Buy snacks');
      expect(await store.saveAccount({ email: 'qa@test.dev', password: 'secret' })).toBeUndefined();
      expect(readFileSync(join(dir, '.codedna', '.gitignore'), 'utf8')).toBe('*\n');
      const read = await store.read();
      expect(read.account).toEqual({ email: 'qa@test.dev' });
      expect(JSON.stringify(read)).not.toContain('secret');
      expect(read.edits?.journeys[0]?.title).toBe('Buy snacks');
      await store.saveAccount({});
      expect((await store.read()).account).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
