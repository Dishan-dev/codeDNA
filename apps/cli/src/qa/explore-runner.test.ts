import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isAiSuspicion, qaTotals, qaVerdict, type RepoBundle } from '@codedna/shared';
import { readQaConfig } from './config.js';
import { exploreRunner, type ExploreDecider } from './explore-runner.js';
import { runQa } from './index.js';

it('validates explorer limits and keeps defaults for omitted settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codedna-explore-config-'));
  const file = join(root, 'codedna.config.json');
  try {
    expect(await readQaConfig(root)).toEqual({});
    await writeFile(file, '{"explore":{"maxSteps":32}}');
    expect(await readQaConfig(root)).toMatchObject({ explore: { maxPages: 10, maxSteps: 32 } });
    for (const explore of [null, [], { maxPages: 31 }, { maxSteps: 0 }, { maxSteps: 3.5 }, { maxSteps: '20' }]) {
      await writeFile(file, JSON.stringify({ explore }));
      await expect(readQaConfig(root)).rejects.toThrow(/explore/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'codedna-explore-'));
  const visited: string[] = [];
  const saved: string[] = [];
  let broken = false;
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    visited.push(path);
    if (path === '/save' && request.method === 'POST') {
      let body = '';
      request.setEncoding('utf8').on('data', (chunk: string) => body += chunk).on('end', () => {
        saved.push(new URLSearchParams(body).get('title') ?? '');
        response.writeHead(303, { Location: '/saved', 'Set-Cookie': 'note-saved=1; Path=/' }).end();
      });
      return;
    }
    const pages: Record<string, string> = {
      '/': '<p>Private body text from the fixture.</p><a href="/notes">Notes</a><a href="/admin">Admin</a><form action="/login"><input type="password" aria-label="Password"><button>Continue</button></form>',
      '/notes': '<form action="/save" method="post"><label>Title <input name="title" required></label><button>Save note</button></form>',
      '/saved': broken ? '<button onclick="throw Error(\'Fixture summary failed\')">Read summary</button>' : '<button onclick="this.textContent=\'Summary opened\'">Read summary</button>',
      '/help': request.headers.cookie?.includes('note-saved=1') ? '<button onclick="this.textContent=\'Help opened\'">Open saved-note help</button>' : '<p>Save a note first.</p>',
    };
    const content = pages[path];
    response.writeHead(content ? 200 : 404, { 'Content-Type': 'text/html' }).end(content);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture did not start.');
  const bundle = { id: 'notes', name: 'Notes', features: ['/help', '/', '/admin', '/notes'].map((page) => ({ page, entryKind: 'link' })) } as RepoBundle;
  return {
    saved,
    visited,
    setBroken: () => { broken = true; },
    context: { root, bundle, appUrl: 'http://127.0.0.1:' + address.port, target: 'local' as const, interact: true, timeoutMs: 45_000, log: () => undefined },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    },
  };
}

it.for([{ name: 'clean', broken: false }, { name: 'planted browser error', broken: true }])('explores a multi-page $name fixture in one browser session', async ({ name, broken }, { skip }) => {
  const app = await fixture();
  const observations: { path: string; history: readonly string[] }[] = [];
  try {
    if (broken) app.setBroken();
    const ai: ExploreDecider = {
      decide: async (snapshot, history) => {
        observations.push({ path: snapshot.path, history });
        const label = snapshot.path === '/' ? 'Notes'
          : snapshot.path === '/notes' ? history.some((step) => step.includes('Fill “Title”')) ? 'Save note' : 'Title'
            : snapshot.path === '/saved' ? history.some((step) => step.includes('Click “Read summary”')) ? '' : 'Read summary'
              : history.some((step) => step.includes('Click “Open saved-note help”')) ? '' : 'Open saved-note help';
        const element = snapshot.elements.find((item) => item.name === label);
        expect(JSON.stringify(snapshot)).not.toMatch(/Private body text|Admin|Password|Continue|Fixture summary failed/);
        if (!element) return { action: 'done', element: -1, reason: '' };
        return { action: label === 'Title' ? 'fill' : 'click', element: element.id, reason: 'Complete the normal task.' };
      },
    };
    const outcome = await runQa({ runners: [exploreRunner], context: { ...app.context, ai, runId: broken ? 'explore-broken' : 'explore-clean' }, version: 'test', confirm: async () => true });
    if (outcome.kind !== 'done') throw new Error('Expected an explorer report.');
    const suite = outcome.report.suites[0]!;
    if (suite.checks.some((check) => /No browser found/.test(check.detail ?? ''))) return skip();
    const check = suite.checks[0]!;
    expect(observations.map((observation) => observation.path)).toEqual(['/', '/notes', '/notes', '/saved', '/saved', '/help', '/help']);
    expect(observations.find(({ path }) => path === '/help')!.history).toEqual(expect.arrayContaining([expect.stringContaining('Click “Save note” on /notes'), expect.stringContaining('Click “Read summary” on /saved')]));
    expect(check.steps).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Click “Open saved-note help” on /help', status: 'passed', decidedBy: 'ai' })]));
    expect(app.saved).toEqual(['QA test']);
    expect(app.visited).not.toContain('/admin');
    expect(check.source).toBe('ai');
    expect(isAiSuspicion(check)).toBe(broken);
    expect(check.status).toBe(broken ? 'warning' : 'passed');
    expect(qaVerdict(qaTotals(outcome.report))).toBe(broken ? 'warning' : 'passed');
    if (broken) {
      expect(check.trace).toMatch(/\.zip$/);
      expect(check.steps).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Click “Read summary” on /saved', status: 'warning', evidence: ['Fixture summary failed'] })]));
    }
    if (process.env.CODEDNA_EXPLORE_BENCH === '1') {
      console.log('Explorer fixture ' + name + ', ' + (isAiSuspicion(check) ? '1 suspicion' : '0 suspicions') + ', ' + suite.note + ', ' + suite.durationMs + ' ms.');
    }
  } finally {
    await app.close();
  }
}, 90_000);

it.for([{ maxPages: 1, maxSteps: 3 }, { maxPages: 10, maxSteps: 1 }])('enforces the page and decision limits %j', async (limits, { skip }) => {
  const app = await fixture();
  const paths: string[] = [];
  try {
    await writeFile(join(app.context.root, 'codedna.config.json'), JSON.stringify({ explore: limits }));
    const ai: ExploreDecider = {
      decide: async (snapshot) => {
        paths.push(snapshot.path);
        return { action: 'click', element: snapshot.elements.find((item) => item.name === 'Notes')?.id ?? -1, reason: '' };
      },
    };
    const outcome = await runQa({ runners: [exploreRunner], context: { ...app.context, ai, runId: 'explore-caps' }, version: 'test', confirm: async () => true });
    if (outcome.kind !== 'done') throw new Error('Expected an explorer report.');
    const check = outcome.report.suites[0]!.checks[0]!;
    if (/No browser found/.test(check.detail ?? '')) return skip();
    expect(paths).toEqual(Array.from({ length: limits.maxSteps }, () => '/'));
    expect(app.visited.includes('/notes')).toBe(limits.maxPages > 1);
    expect(app.visited).not.toContain('/help');
  } finally {
    await app.close();
  }
}, 60_000);
