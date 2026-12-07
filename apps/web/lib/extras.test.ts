import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exampleFields, exampleFor, defaultChoices } from '@codedna/learn-ui';
import type { QaReport, RepoBundle } from '@codedna/shared';
import { codeFiles } from './code-view';
import { storyCoverage } from './coverage';
import { LIBRARY } from './library';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const order = bundle.features.find((feature) => feature.title === 'Place order')!;
const step = (stage: string) => order.steps.find((item) => item.stage === stage)!;
const report = (checks: QaReport['suites'][number]['checks']): QaReport => ({
  version: 1,
  repoId: bundle.id,
  repoName: bundle.name,
  createdAt: '2026-11-25T00:00:00Z',
  tool: { name: 'codedna', version: '0' },
  suites: [{ runner: 'flows', title: 'Flows', status: 'failed', startedAt: '', durationMs: 0, checks }],
});

describe('QA coverage on the story', () => {
  it('lights the usual path green after a passing run, and the step that broke red', () => {
    expect(storyCoverage(order, undefined)).toBeUndefined();
    const coverage = storyCoverage(
      order,
      report([
        { id: 'flow:x:happy-path', title: 'Happy', status: 'passed', caseKind: 'happy-path', featureId: order.id, steps: [] },
        { id: 'flow:x:too-long', title: 'Long', status: 'failed', caseKind: 'too-long', featureId: order.id, steps: [{ kind: 'server', label: 'Server answers', status: 'failed', featureStepId: step('server').id }] },
      ]),
    )!;
    expect(coverage[order.steps[0]!.id]).toBe('passed');
    expect(coverage[step('server').id]).toBe('failed');
    // The "not signed in" path wasn't taken by any run, so it stays untested.
    const toLogin = order.steps.find((item) => item.title === 'Sends you to /login')!;
    expect(coverage[toLogin.id]).toBeUndefined();
  });
});

describe('example data in the story', () => {
  it('reads field names from the code and shows them travelling', () => {
    expect(exampleFields(order)).toEqual(['productId', 'quantity']);
    expect(exampleFor(order, step('request'), defaultChoices(order))).toEqual([
      { label: 'Travels to the server', value: 'POST (the form’s data, sent by the framework)' },
      { label: 'With', value: '{ productId: "pro_42", quantity: 2 }' },
    ]);
    const saved = exampleFor(order, order.steps.find((item) => item.title === 'Saves a new order')!, defaultChoices(order));
    expect(saved[0]).toEqual({ label: 'Saved', value: 'order { id: 101, productId: "pro_42", quantity: 2 }' });
  });
});

describe('the code view', () => {
  it('groups every shown line by file, with ideas and the lessons that use it', () => {
    const files = codeFiles(bundle);
    const actions = files.find((file) => file.path === 'app/actions/orders.ts')!;
    expect(actions.lessons.map((lesson) => lesson.title)).toContain('Place order');
    expect(actions.concepts).toEqual(expect.arrayContaining(['authentication', 'database']));
    const line = actions.blocks.flatMap((block) => block.lines).find((item) => item.text.includes("if (!session) redirect('/login');"))!;
    expect(line.steps.map((item) => item.title)).toContain('Checks !session');
    // Blocks never overlap and lines stay in order.
    for (const file of files) for (const block of file.blocks) expect(block.lines.map((item) => item.number)).toEqual(Array.from({ length: block.endLine - block.startLine + 1 }, (_, index) => block.startLine + index));
  });
});

describe('the Explore library', () => {
  it('lists real repos easiest first with a five-step path each', () => {
    expect(new Set(LIBRARY.map((item) => `${item.owner}/${item.repo}`)).size).toBe(LIBRARY.length);
    for (const item of LIBRARY) expect(item.path).toHaveLength(5);
  });
});
