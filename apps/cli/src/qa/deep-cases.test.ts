import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { qaPlanFor, type Feature, type RepoBundle } from '@codedna/shared';
import { launchBrowser } from './browser.js';
import { directPage, mobileProblem, phoneOptions, waitForRecovery } from './deep-cases.js';
import { flowsRunner } from './flows-runner.js';
import { generatedInputs } from './generated-inputs.js';
import { runQa } from './index.js';
import { walkRunner } from './walk-runner.js';

const save = {
  id: 'save', title: 'Save note', entryKind: 'form-action', page: '/',
  steps: [{ id: 's0', title: 'You press “Save note”', stage: 'click' }], branches: [],
  effects: [{ kind: 'api-call', label: 'POST /api/notes' }, { kind: 'redirect', label: 'redirects to /thanks' }],
} as unknown as Feature;

it('adds the extra cases with the original consent requirements', () => {
  const base = qaPlanFor(save);
  const deep = qaPlanFor(save, { deep: true });
  expect(deep.cases.slice(0, base.cases.length)).toEqual(base.cases);
  expect(Object.fromEntries(deep.cases.slice(base.cases.length).map(({ kind, acts }) => [kind, acts]))).toEqual({
    'mobile-reach': false, 'mobile-happy-path': true, 'server-error': true, 'server-timeout': true, offline: true,
    'refresh-midway': true, 'back-after-submit': true, 'whitespace-only': true, 'negative-zero-decimal': true, 'deep-link': false,
  });
  expect(['/thanks', '/account/settings'].every(directPage)).toBe(true);
  expect(['//elsewhere.test', '/orders/*', '/api/notes', '/%2fother', '/notes/../logout', '/sign-out'].some(directPage)).toBe(false);
});

it('generates repeatable form values with a test-only email domain', async () => {
  const first = await generatedInputs(1234);
  expect(await generatedInputs(1234)).toEqual(first);
  expect((await generatedInputs(1235)).sentence).not.toBe(first.sentence);
  expect(first.email).toBe('qa+1234@example.test');
}, 20_000);

it('compares a traced page gate with what a fresh local browser sees without submitting', async ({ skip }) => {
  const root = await mkdtemp(join(tmpdir(), 'codedna-page-access-'));
  const methods: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    methods.push(request.method);
    if (request.url === '/denied') response.writeHead(403).end();
    else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<form method="POST"><button>Save note</button></form>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture did not start');
    const features = ['/visible', '/denied'].map((page): Feature => ({
      ...save, id: page.slice(1), page,
      gates: [{ kind: 'signed-in', scope: 'layout', confidence: 'conventional', code: { path: 'app/layout.tsx', startLine: 4, endLine: 4, highlightLine: 4 }, onFail: { status: 403 } }],
    }));
    const context = { root, bundle: { id: 'notes', name: 'Notes', features } as RepoBundle, appUrl: `http://127.0.0.1:${address.port}`, target: 'local' as const, timeoutMs: 30_000, log: () => undefined, interact: false, runId: 'page-access' };
    const run = await runQa({ runners: [flowsRunner], context, version: 'test' });
    if (run.kind === 'done' && run.report.suites.some((suite) => /No browser found/.test(suite.note ?? ''))) return skip();
    if (run.kind !== 'done') throw new Error('Missing page access report');
    expect(run.report.suites[0]?.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ page: '/visible', status: 'warning', detail: expect.stringContaining('Protected in code but opens signed out'), evidence: expect.arrayContaining(['Sign-in check in app/layout.tsx:4']) }),
      expect.objectContaining({ page: '/denied', status: 'passed', detail: 'The browser was denied entry as the code expects.' }),
    ]));
    expect(methods.every((method) => method === 'GET')).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);

it('catches mobile overflow, a blocked tap and a spinner that stays visible', async ({ skip }) => {
  const browser = await launchBrowser().catch((error: Error) => error);
  if (browser instanceof Error && /No browser found/.test(browser.message)) return skip();
  if (browser instanceof Error) throw browser;
  try {
    const context = await browser.newContext(await phoneOptions());
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const viewport = '<meta name="viewport" content="width=device-width,initial-scale=1">';
    const button = page.getByRole('button', { name: 'Save' });
    await page.setContent(`${viewport}<button>Save</button><div style="width:600px">Wide element</div>`);
    expect(await mobileProblem(page, button)).toContain('sideways');
    await page.setContent(`${viewport}<button>Save</button><div style="position:fixed;inset:0"></div>`);
    expect(await mobileProblem(page, button)).toContain('covers');
    await page.setContent(`${viewport}<button hidden>Save</button>`);
    expect(await mobileProblem(page, undefined)).toContain('hidden');
    await page.setContent('<p role="alert">Could not save. Try again.</p><div role="progressbar">Saving…</div>');
    expect(await waitForRecovery(page, [], () => true, () => false, 200)).toEqual({ error: true, busy: true });
    await page.setContent('<p>Note editor</p>');
    expect(await waitForRecovery(page, [], () => true, () => false, 200)).toEqual({ error: false, busy: false });
    await page.route('http://127.0.0.1/simulated-response', (route) => route.fulfill({ status: 500, json: { error: 'Simulated service error' } }));
    await page.goto('http://127.0.0.1/simulated-response');
    expect(await waitForRecovery(page, [], () => true, () => false, 200)).toEqual({ error: false, busy: false });
  } finally {
    await browser.close();
  }
}, 70_000);

it('runs deeper cases against a form in the real browser and reports accessibility separately', async ({ skip }) => {
  const root = await mkdtemp(join(tmpdir(), 'codedna-deep-'));
  const sent: URLSearchParams[] = [];
  const slow = '<div id="loading" role="progressbar" aria-label="Saving" hidden>Saving…</div>';
  const form = `<style>.phone-only { display: none } @media (max-width: 480px) { .phone-only { display: inline-block } }</style>
  <main><h1>Write a note</h1><button class="phone-only"></button><form>
    <label>Name <input name="name" required></label>
    <label>Quantity <input name="quantity" type="number" min="0" max="10" step="0.5" required></label>
    <button type="submit">Save note</button>${slow}<p role="alert" id="error"></p>
  </form></main><script>
    const form = document.querySelector('form');
    const error = document.querySelector('#error');
    const loading = document.querySelector('#loading');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new URLSearchParams(new FormData(form));
      if (!data.get('name').trim()) { error.textContent = 'Name is required.'; return; }
      if (!loading.hidden) return;
      loading.hidden = false;
      try {
        const response = await fetch('/api/notes', { method: 'POST', body: data });
        if (!response.ok) throw new Error('Save failed');
        location.assign('/thanks');
      } catch { error.textContent = 'Could not save. Try again.'; }
      finally { loading.hidden = true; }
    });
  </script>`;
  const server = createServer((request, response) => {
    if (request.method === 'POST' && request.url === '/api/notes') {
      let body = '';
      request.setEncoding('utf8').on('data', (text: string) => body += text).on('end', () => {
        sent.push(new URLSearchParams(body));
        response.writeHead(201).end();
      });
      return;
    }
    const content = request.url === '/' ? form : request.url === '/thanks' ? '<main><h1>Note saved</h1><button></button></main>' : undefined;
    response.writeHead(content ? 200 : 404, { 'Content-Type': 'text/html' }).end(content && `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test notes</title></head><body>${content}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture did not start');
    const context = { root, bundle: { id: 'notes', name: 'Notes', features: [save] } as RepoBundle, appUrl: `http://127.0.0.1:${address.port}`, target: 'local' as const, deep: true, timeoutMs: 150_000, log: () => undefined };
    const run = (interact: boolean) => runQa({ runners: [walkRunner, flowsRunner], context: { ...context, interact, runId: interact ? 'deep-full' : 'deep-look' }, version: 'test', confirm: async () => true });
    const look = await run(false);
    if (look.kind === 'done' && look.report.suites.some((suite) => /No browser found/.test(suite.note ?? ''))) return skip();
    expect(look.kind).toBe('done');
    if (look.kind !== 'done') throw new Error('Missing look-only report');
    expect(look.report.suites.find((suite) => suite.runner === 'flows')?.checks.map((check) => check.caseKind)).toEqual(['reach', 'mobile-reach', 'deep-link']);
    expect(sent).toHaveLength(0);
    expect(look.report.suites.find((suite) => suite.runner === 'accessibility')?.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ page: '/', status: 'passed', id: 'accessibility:/:scan' }),
      expect.objectContaining({ page: '/', status: 'warning', id: 'accessibility:/:phone:button-name' }),
      expect.objectContaining({ page: '/thanks', status: 'warning', id: 'accessibility:/thanks:button-name' }),
    ]));
    const full = await run(true);
    if (full.kind !== 'done') throw new Error('Missing full report');
    const checks = full.report.suites.find((suite) => suite.runner === 'flows')?.checks ?? [];
    for (const { kind } of qaPlanFor(save, { deep: true }).cases.slice(qaPlanFor(save).cases.length)) {
      const check = checks.find((item) => item.caseKind === kind);
      expect(check?.status, JSON.stringify(check)).toBe('passed');
    }
    expect(checks.find((item) => item.caseKind === 'mobile-happy-path')?.steps?.find((step) => step.kind === 'request')?.http).toMatchObject({ method: 'POST', status: 201 });
    for (const kind of ['server-error', 'server-timeout', 'offline']) expect(checks.find((item) => item.caseKind === kind)?.detail).toContain('showed a visible error');
    expect(sent.some((body) => body.get('quantity') === '0')).toBe(true);
    expect(sent.some((body) => body.get('quantity') === '1.5')).toBe(true);
    expect(sent.some((body) => body.get('quantity') === '-1' || !body.get('name')?.trim())).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}, 250_000);
