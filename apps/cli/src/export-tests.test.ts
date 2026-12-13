import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import type { Feature, QaReport, RepoBundle } from '@codedna/shared';
import { exportPlaywrightSpecs } from './export-tests.js';
import { main } from './main.js';
import { launchBrowser } from './qa/browser.js';

const workerUrl = new URL('../../../packages/node/dist/worker.js', import.meta.url);
const playwright = createRequire(new URL('../../web/package.json', import.meta.url));
const require = createRequire(import.meta.url);
const execute = promisify(execFile);

interface SuiteResult {
  suites?: SuiteResult[];
  specs?: { title: string; tests: { results: { status: string }[] }[] }[];
}

function resultsIn(suite: SuiteResult): NonNullable<SuiteResult['specs']> {
  return [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(resultsIn)];
}

function testFeature(title: string, page: string): Feature {
  return {
    id: title, key: title, title, page, entryKind: 'event-handler',
    steps: [{ stage: 'click', title: 'You click “' + title + '”', code: { path: 'app/page.tsx', highlightLine: 1 } }],
    effects: [], branches: [],
  } as unknown as Feature;
}

it('uses a matching concrete run page, preserves existing specs, and avoids copied inputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codedna-export-'));
  const feature = testFeature('Open note', '/notes/[id]');
  const catchAll = testFeature('Open project', '/projects/[...sections]');
  const bundle = { id: 'notes', features: [feature, catchAll, testFeature('Remove note', '/notes'), testFeature('Place order', '/order'), testFeature('Sign out', '/sign-out')] } as RepoBundle;
  try {
    await mkdir(join(root, '.codedna'));
    const report = {
      version: 1, repoId: bundle.id, repoName: 'Notes', appUrl: 'https://production.example.test',
      createdAt: '2030-01-01T00:00:00Z', tool: { name: 'codedna', version: 'test' },
      suites: [{ runner: 'flows', title: 'Flows', status: 'passed', startedAt: '', durationMs: 0, checks: [
        { id: 'outside', title: 'Other page', featureId: feature.id, caseKind: 'reach', page: '/other/demo', status: 'passed' },
        { id: 'valid', title: 'Reach a note', featureId: feature.id, caseKind: 'reach', page: '/notes/demo', status: 'passed', inputs: { Secret: 'fixture-private-value' } },
        { id: 'catch-all', title: 'Reach a project', featureId: catchAll.id, caseKind: 'reach', page: '/projects/team/design', status: 'passed' },
      ] }],
    } satisfies QaReport;
    await writeFile(join(root, '.codedna', 'qa-report.json'), JSON.stringify(report));

    expect(await exportPlaywrightSpecs(root, bundle)).toMatchObject({ created: 4, kept: 0, omitted: 1, fixmes: 2 });
    const directory = join(root, 'tests', 'codedna');
    const files = await readdir(directory);
    expect(files).toHaveLength(4);
    const project = await readFile(join(directory, files.find((name) => name.startsWith('open-project-'))!), 'utf8');
    expect(project).toContain("new URL('/projects/team/design',");
    const file = join(directory, files.find((name) => name.startsWith('open-note-'))!);
    const contents = await readFile(file, 'utf8');
    expect(contents).toContain("new URL('/notes/demo', baseURL ?? 'http://localhost:3000')");
    expect(contents).not.toMatch(/fixture-private-value|production\.example\.test|\/other\/demo/);
    const remove = await readFile(join(directory, files.find((name) => name.startsWith('remove-note-'))!), 'utf8');
    expect(remove).toContain('test.fixme(true,');
    expect(remove).not.toContain('await trigger.click()');
    const order = await readFile(join(directory, files.find((name) => name.startsWith('place-order-'))!), 'utf8');
    expect(order).toContain('test.fixme(true,');
    expect(order).not.toContain('await trigger.click()');

    await writeFile(file, contents + '// Keep my edits.\n');
    expect(await exportPlaywrightSpecs(root, bundle, { deep: true })).toMatchObject({ created: 0, kept: 4 });
    expect(await readFile(file, 'utf8')).toBe(contents + '// Keep my edits.\n');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects an output junction into another directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codedna-junction-'));
  try {
    const outside = join(root, 'untouched');
    await mkdir(outside);
    await mkdir(join(root, 'tests'));
    await symlink(outside, join(root, 'tests', 'codedna'), 'junction');
    await expect(exportPlaywrightSpecs(root, { id: 'notes', features: [testFeature('Read note', '/notes')] } as RepoBundle)).rejects.toThrow('regular tests/codedna folder');
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const form = '<form><label>Title <input name="title" required></label>' +
  '<label>Quantity <input name="quantity" type="number" min="0" max="10" step="0.5" required></label>' +
  '<button type="submit">Save note</button><div role="progressbar" hidden>Saving…</div><p role="alert"></p></form>';

it('runs the CLI exports in standalone Playwright and catches a changed server response', async ({ skip }) => {
  let channel: string | undefined;
  const browser = await launchBrowser(async (options) => {
    const started = await chromium.launch(options);
    channel = options.channel;
    return started;
  }).catch((error: Error) => error);
  if (browser instanceof Error && /No browser found/.test(browser.message)) return skip();
  if (browser instanceof Error) throw browser;
  await browser.close();

  const root = await mkdtemp(join(tmpdir(), 'codedna-export-fixture-'));
  const posted: URLSearchParams[] = [];
  let failSave = false;
  const server = createServer((request, response) => {
    if (request.url === '/api/notes' && request.method === 'POST') {
      let body = '';
      request.setEncoding('utf8').on('data', (chunk: string) => body += chunk).on('end', () => {
        posted.push(new URLSearchParams(body));
        response.writeHead(failSave ? 500 : 201).end();
      });
      return;
    }
    const html = request.url === '/thanks' ? '<main><h1>Note saved</h1><a href="/">Write a note</a></main>'
      : request.url === '/' ? '<main><h1>Notes</h1>' + form + '</main><script>' +
      "const form = document.querySelector('form');" +
      "const error = document.querySelector('[role=alert]');" +
      "const progress = document.querySelector('[role=progressbar]');" +
      "form.addEventListener('submit', async (event) => {" +
      "event.preventDefault(); if (!progress.hidden) return;" +
      "const data = new URLSearchParams(new FormData(form));" +
      "if (!data.get('title').trim()) { error.textContent = 'Title is required.'; return; }" +
      "progress.hidden = false;" +
      "try { const response = await fetch('/api/notes', { method: 'POST', body: data });" +
      "if (!response.ok) throw Error('Save failed'); location.assign('/thanks');" +
      "} catch { error.textContent = 'Could not save. Try again.'; } finally { progress.hidden = true; }" +
      "});</script>" : undefined;
    response.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html' }).end(html && '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notes</title></head><body>' + html + '</body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture did not start.');
    const origin = 'http://127.0.0.1:' + address.port;
    await mkdir(join(root, 'app', 'thanks'), { recursive: true });
    await writeFile(join(root, 'package.json'), '{"name":"export-fixture","dependencies":{"next":"15.5.28","react":"19.0.0"}}');
    const jsx = form.replace('<form>', '<form onSubmit={saveNote}>').replace(/(<input[^>]+)>/g, '$1 />');
    await writeFile(join(root, 'app', 'page.tsx'), "import { useRouter } from 'next/navigation';\nexport default function Page() { const router = useRouter(); async function saveNote(event) { event.preventDefault(); const response = await fetch('/api/notes', { method: 'POST', body: new FormData(event.currentTarget) }); if (response.ok) router.push('/thanks'); } return " + jsx + "; }\n");
    await writeFile(join(root, 'app', 'thanks', 'page.tsx'), "import Link from 'next/link'; export default function Page() { return <Link href=\"/\">Write a note</Link>; }");

    const log: string[] = [];
    const code = await main(['export-tests', '--url', origin, '--deep'], {
      cwd: root, workerUrl, out: (text) => log.push(text), err: (text) => log.push(text),
      fetch: async () => { throw new Error('Export should not open the app.'); },
      loadUi: async () => { throw new Error('Export should not load the CodeDNA web UI.'); },
    });
    expect(code, log.join('\n')).toBe(0);
    expect(posted).toHaveLength(0);
    const directory = join(root, 'tests', 'codedna');
    const files = (await readdir(directory)).filter((name) => name.endsWith('.spec.ts'));
    const formSpec = files.find((name) => name.startsWith('save-note-'));
    expect(formSpec, files.join('\n')).toBeDefined();
    const exported = await readFile(join(directory, formSpec!), 'utf8');
    expect(exported).toContain("page.getByRole('button', { name: 'Save note'");
    expect(exported).toContain('Server error');
    expect(exported).toContain('Go back after submitting');

    const playwrightPackage = dirname(playwright.resolve('@playwright/test/package.json'));
    await mkdir(join(root, 'node_modules', '@playwright'), { recursive: true });
    await symlink(playwrightPackage, join(root, 'node_modules', '@playwright', 'test'), 'junction');
    const cli = playwright.resolve('@playwright/test/cli');
    const options = { cwd: root, timeout: 100_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true };
    await execute(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--strict', '--noUnusedLocals', '--skipLibCheck', '--target', 'ES2022', '--module', 'NodeNext', ...files.map((file) => join(directory, file))], options);
    const config = ['test', '--config', directory];
    const discovery = await execute(process.execPath, [cli, ...config, '--list'], options);
    expect(discovery.stdout).toContain('Save note — Filled in properly');
    await writeFile(join(directory, 'playwright.config.ts'), "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ use: " + JSON.stringify(channel ? { channel } : {}) + " });\n");

    const suite = await execute(process.execPath, [cli, ...config, '--workers=1', '--reporter=json'], options).catch((error: Error & { stdout?: string; stderr?: string }) => {
      throw new Error([error.message, error.stdout, error.stderr].join('\n'));
    });
    const passed = resultsIn(JSON.parse(suite.stdout) as SuiteResult)
      .filter((spec) => spec.tests.some((test) => test.results.some((result) => result.status === 'passed')))
      .map((spec) => spec.title);
    for (const title of ['Filled in properly', 'Works on a phone', 'Sent empty', 'Server error', 'Server times out', 'Connection goes offline', 'Refresh while filling in the form', 'Go back after submitting']) {
      expect(passed).toContain('Save note — ' + title);
    }
    expect(posted.some((value) => value.get('title') === 'QA test')).toBe(true);
    expect(posted.some((value) => value.get('quantity') === '1.5')).toBe(true);

    failSave = true;
    const regression = await execute(process.execPath, [cli, ...config, '--workers=1', '--reporter=line', '--grep', 'Filled in properly'], options)
      .then(() => undefined, (error: Error & { code?: number; stdout?: string }) => error);
    expect(regression?.code).toBe(1);
    expect(regression?.stdout).toContain('Save note');
    expect(stripVTControlCharacters(regression?.stdout ?? '')).toMatch(/Received:\s+500/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
