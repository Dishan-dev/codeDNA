import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { analyzeRepository, buildRepoBundle, featureSlug as coreSlug } from '@codedna/core';
import type { QaCheck, QaReport } from '@codedna/shared';
import { loadFixture } from '../../../packages/core/fixtures/load.js';
import { approveTestCopy, cliCommand, failurePlace, featureSlug, flowSteps, flowTitle, flowTree, healthSummary, isMain, liveFlowCounts, problemsFrom, replayFile, serverUrlFrom, shellQuote } from './model.js';
import { checkNode, defaultCliEntry, supportsNode } from './cli.js';
import { needsTestAccount, testHelp as helpForTest, TestStartError, wordingFallback } from './start-errors.js';

const shop = analyzeRepository(loadFixture('shop-app'));

describe('the sidebar list', () => {
  it('shows the same main flows as Home, one per button, in their parts', () => {
    const parts = flowTree(shop.features);
    const flows = parts.flatMap((part) => part.flows);
    expect(flows.length).toBeGreaterThan(0);
    expect(flows.every((flow) => isMain(flow.feature))).toBe(true);
    expect(flows.some((flow) => flow.feature.entryKind === 'link')).toBe(false);
    expect(new Set(flows.map((flow) => `${flow.feature.title}|${flow.feature.page}`)).size).toBe(flows.length);
    for (const part of parts) expect(part.flows.every((flow) => (flow.feature.section ?? flow.feature.area ?? 'Your app') === part.title)).toBe(true);
  });

  it('links each flow to its page in the app, with the same slug the app uses', () => {
    const bundle = buildRepoBundle('local-shop', shop, { kind: 'local' } as never);
    for (const flow of flowTree(shop.features).flatMap((part) => part.flows)) {
      expect(flow.slug).toBe(coreSlug(flow.feature.key));
      expect(flow.slug).toBe(bundle.slugs[flow.feature.id]);
    }
    expect(featureSlug('')).toBe(coreSlug(''));
  });

  it('takes each flow’s health from the last test, broken ones first', () => {
    const [first, second] = flowTree(shop.features).flatMap((part) => part.flows);
    expect(first && second).toBeTruthy();
    const check = (featureId: string, status: 'passed' | 'failed') => ({ id: `flow:${featureId}:reach`, title: 'reach', status, featureId });
    const report = { suites: [{ runner: 'flows', title: 'Flows', status: 'failed', startedAt: '', durationMs: 0, checks: [check(first!.feature.id, 'passed'), check(second!.feature.id, 'failed')] }] } as unknown as QaReport;
    const flows = flowTree(shop.features, report).flatMap((part) => part.flows);
    expect(flows.find((flow) => flow.feature.id === first!.feature.id)?.health).toBe('reachable');
    expect(flows.find((flow) => flow.feature.id === second!.feature.id)?.health).toBe('broken');
    const part = flowTree(shop.features, report).find((item) => item.flows.some((flow) => flow.feature.id === second!.feature.id))!;
    expect(part.flows[0]?.health).toBe('broken');
    expect(healthSummary(flowTree(shop.features, report))).toMatch(/1 broken · 1 reachable · \d+ untested$/);
    expect(healthSummary(flowTree(shop.features))).toMatch(/flows? found · not tested yet$/);
  });

  it('marks checkout as working when its happy-path check passes', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const report = { suites: [{ runner: 'flows', checks: [{ id: `flow:${order.id}:happy-path`, status: 'passed' }] }] } as QaReport;
    expect(flowTree([order], report)[0]?.flows[0]?.health).toBe('works');
  });

  it('surfaces failures on alternate controls while keeping both controls runnable', () => {
    const order = shop.features.find((feature) => feature.title === 'Place order')!;
    const features = ['passed', 'warning', 'ai', 'flaky', 'failed'].map((id) => ({ ...order, id, key: id }));
    const report = { suites: [{ runner: 'flows', checks: features.map(({ id }) => ({
      id: `flow:${id}:happy-path`,
      status: id === 'ai' ? 'warning' : id,
      source: id === 'ai' ? 'ai' : 'confirmed',
    })) }] } as unknown as QaReport;
    expect(flowTree(features, report)[0]?.flows).toMatchObject([{ id: 'passed', feature: { id: 'failed' }, health: 'broken', places: 5 }]);
    expect(flowTree(features, report, true)[0]?.flows.map((flow) => flow.health)).toEqual(['broken', 'flaky', 'ai', 'works', 'look']);
  });

  it('names labelled actions using the page and the handler', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const trigger = order.steps[0]!;
    const next = { ...order, title: 'Up next:', page: '/learn', steps: [{ ...trigger, title: 'You click “Up next”' }] };
    expect(flowTitle(next)).toBe('Go to the next lesson');
    expect(flowTitle({ ...next, title: 'Contact:', codeName: 'handleSaveContact', steps: [{ ...trigger, title: 'You click “Contact”' }] })).toBe('Save contact');
    expect(flowTitle({ ...order, title: 'Order ·', codeName: 'handler', steps: [] })).toBe('Submit “Order”');
    expect(flowTitle({ ...order, entryKind: 'link', title: 'Docs?', steps: [] })).toBe('Open “Docs”');
  });

  it('turns conditions and named calls into plain steps and merges consecutive repeats', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const step = order.steps[0]!;
    const test = { ...step, id: 'guard', title: 'Checks !url', stage: 'check' as const };
    const stop = { ...step, id: 'stop', title: 'Stops early', stage: 'client' as const };
    const call = { ...step, id: 'call', title: 'Runs live.start, passed in from outside', stage: 'client' as const };
    const flow = {
      ...order,
      steps: [test, stop, call, { ...call, id: 'repeat' }],
      branches: [{ id: 'branch', stepId: test.id, condition: 'if (!url)', outcomes: [{ id: 'yes', label: 'Yes', nextStepId: stop.id }] }],
    };
    expect(flowSteps(flow).map(({ label, step, related }) => [label, step.id, related.map((item) => item.id)])).toEqual([
      ['If no app address is set → stops early', 'guard', ['stop']], ['Start', 'call', ['repeat']],
    ]);
  });

  it('includes navigation and secondary buttons in the Testing panel', () => {
    const everyControl = flowTree(shop.features, undefined, true).flatMap((part) => part.flows);
    expect(everyControl.some(({ feature }) => feature.entryKind === 'link')).toBe(true);
    expect(everyControl.some(({ feature }) => feature.entryKind === 'event-handler' && feature.importance === 'detail')).toBe(true);
  });

  it('shows flaky results and AI suspicions as warnings and only links local replay archives', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const trace = 'run-20261213-120000/save-1-happy-path.zip';
    const check = { id: `flow:${order.id}:happy-path`, title: 'Place order', status: 'flaky', source: 'confirmed', featureId: order.id, trace } as const;
    const report = { suites: [{ runner: 'flows', checks: [check] }] } as QaReport;
    expect(flowTree([order], report)[0]?.flows[0]).toMatchObject({ health: 'flaky', trace });
    expect(problemsFrom([order], report)[0]).toMatchObject({ severity: 'warning', message: expect.stringContaining('Flaky') });
    const ai = { suites: [{ runner: 'flows', checks: [{ ...check, status: 'failed', source: 'ai' }] }] } as QaReport;
    expect(flowTree([order], ai)[0]?.flows[0]?.health).toBe('ai');
    expect(problemsFrom([order], ai)[0]).toMatchObject({ severity: 'warning', message: expect.stringContaining('AI suspicion') });
    expect(replayFile(trace)).toBe(`.codedna/qa/${trace}`);
    expect(replayFile('run-20261213-120000/../../other.zip')).toBeUndefined();
    expect(replayFile('https://example.test/archive.zip')).toBeUndefined();
  });

  it('reports zero actions when the browser opened a page but found the wrong controls', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const link = shop.features.find((item) => item.entryKind === 'link')!;
    const features = new Map(shop.features.map((feature) => [feature.id, feature]));
    const missing = { id: 'missing', title: 'Checkout', status: 'warning', featureId: order.id, steps: [{ kind: 'open', label: 'Open checkout', status: 'passed' }, { kind: 'find', label: 'Find order button', status: 'warning' }, { kind: 'press', label: 'Press order button', status: 'skipped' }] } as const;
    expect(liveFlowCounts([{ ...missing, steps: [...missing.steps] }], features)).toEqual({ found: 0, actions: 0, links: 0 });
    expect(liveFlowCounts([
      { ...missing, featureId: order.id, steps: [{ kind: 'find', label: 'Find order button', status: 'passed' }, { kind: 'press', label: 'Press order button', status: 'failed' }] },
      { ...missing, featureId: link.id, steps: [{ kind: 'find', label: 'Find link', status: 'passed' }, { kind: 'press', label: 'Follow link', status: 'passed' }] },
    ], features)).toEqual({ found: 2, actions: 1, links: 1 });
  });
});

describe('failures in the code', () => {
  const order = shop.features.find((feature) => feature.title === 'Place order')!;
  const serverStep = order.steps.find((step) => step.stage === 'server')!;
  const failed = {
    id: `flow:${order.id}:reach`,
    title: 'Place order — It can be reached',
    status: 'failed' as const,
    featureId: order.id,
    page: '/checkout',
    detail: 'The server answered 500.',
    steps: [
      { kind: 'open' as const, label: 'Open /checkout', status: 'passed' as const },
      { kind: 'server' as const, label: 'Server answers', status: 'failed' as const, featureStepId: serverStep.id },
    ],
  };

  it('points at the step that failed, or where the flow starts', () => {
    expect(failurePlace(failed, order)).toEqual({ path: serverStep.code.path, line: serverStep.code.highlightLine, endLine: serverStep.code.highlightEndLine ?? serverStep.code.highlightLine });
    expect(failurePlace({ ...failed, steps: [] }, order).path).toBe(order.entry.path);
  });

  it('lists one problem per flow, its worst, from flows and journeys', () => {
    const report = {
      suites: [
        { runner: 'flows', checks: [{ ...failed, id: 'a', status: 'warning', detail: 'Slow.' }] },
        { runner: 'journeys', checks: [{ ...failed, id: 'b', journeyId: 'j-1', title: 'Place order' }] },
        { runner: 'walk', checks: [{ ...failed, id: 'c' }] },
      ],
    } as unknown as QaReport;
    const problems = problemsFrom(shop.features, report);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ severity: 'error', path: serverStep.code.path, featureId: order.id });
    expect(problems[0]!.message).toBe('Broken · journey “Place order” on /checkout. The server answered 500.');
    expect(problemsFrom(shop.features, undefined)).toEqual([]);
  });
});

describe('running codedna', () => {
  it('finds the page address in what codedna prints', () => {
    expect(serverUrlFrom('4 lessons ready for Snackshop.\nOpen http://localhost:4795/r/local-snackshop\nYour code stays')).toBe('http://localhost:4795/r/local-snackshop');
    expect(serverUrlFrom('Reading your files…')).toBeUndefined();
  });

  it('quotes folders for the shell, spaces and quotes included', () => {
    expect(shellQuote('C:\\My Apps\\shop', 'win32')).toBe('"C:\\My Apps\\shop"');
    expect(shellQuote("/home/me/it's mine", 'linux')).toBe(`'/home/me/it'\\''s mine'`);
  });

  it('uses the bundled CLI unless a command is set', () => {
    const entry = 'dist/cli/dist/cli.js';
    expect(cliCommand(undefined, entry)).toEqual({ entry });
    expect(cliCommand('  ', entry)).toEqual({ entry });
    expect(cliCommand(' codedna ', entry)).toBe('codedna');
    expect(supportsNode('v20.19.0')).toBe(true);
    expect(supportsNode('v22.12.0')).toBe(false);
    expect(supportsNode('v22.13.0')).toBe(true);
    expect(supportsNode('v24.0.0')).toBe(true);
    const checkout = fileURLToPath(import.meta.url);
    expect(defaultCliEntry(entry, checkout, false)).toBe(entry);
    expect(defaultCliEntry(entry, checkout, true)).toBe(checkout);
  });

  it('reports a missing bundled CLI without requiring one for a command override', async () => {
    await expect(checkNode({ entry: `${fileURLToPath(import.meta.url)}/missing-cli.js` })).rejects.toThrow(/bundled CLI is missing/);
    await expect(checkNode('codedna')).resolves.toBeUndefined();
  });

  it('maps test blockers to actions and keeps raw stack traces out of notifications', () => {
    expect(helpForTest(new Error('No browser found that CodeDNA could start.')).action).toBe('Install Chromium');
    expect(helpForTest(new Error('This page needs you to sign in')).action).toBe('Open test account settings');
    expect(helpForTest(new Error('spawn node ENOENT')).action).toBe('Get Node.js');
    expect(helpForTest(new Error('Nothing is answering at localhost')).action).toBe('Open App URL setting');
    expect(helpForTest(new TestStartError('port', 'CodeDNA could not find the app port.')).action).toBe('Open App URL setting');
    expect(helpForTest(new Error('Unexpected error\n    at worker.js:5:7'))).toMatchObject({ message: 'CodeDNA could not complete the test.', action: 'Show output' });
    expect(helpForTest(new Error('Cannot import an app dependency'))).toMatchObject({ help: 'output' });
    expect(helpForTest(wordingFallback('Gemini returned 429'))).toMatchObject({ message: 'The AI provider reached its limit. Using plain wording for now.', action: 'Open AI settings' });
  });

  it('offers the test account based on a confirmed sign-in requirement', () => {
    const check: QaCheck = { id: 'flow:f:reach', title: 'Your orders', status: 'warning', steps: [{ kind: 'open', label: 'Open your orders', status: 'warning', http: { method: 'GET', url: 'http://localhost:3000/orders', status: 401 } }] };
    expect(needsTestAccount(check)).toBe(true);
    expect(needsTestAccount({ ...check, source: 'ai' })).toBe(false);
    expect(needsTestAccount({ ...check, steps: [], detail: 'The page changed.' })).toBe(false);
  });

  it('remembers a test copy only after consent and asks again for a different app or origin', async () => {
    const saved = new Map<string, boolean>();
    const state = { get: (key: string) => saved.get(key), update: async (key: string, value: boolean) => { saved.set(key, value); } };
    let prompts = 0;
    const ask = async (approved: boolean) => { prompts++; return approved; };
    await expect(approveTestCopy(state, 'app-a', 'http://localhost:3000', () => ask(false))).resolves.toBe(false);
    expect(saved.size).toBe(0);
    await expect(approveTestCopy(state, 'app-a', 'http://localhost:3000', () => ask(true))).resolves.toBe(true);
    await expect(approveTestCopy(state, 'app-a', 'http://localhost:3000/orders', () => ask(false))).resolves.toBe(true);
    await expect(approveTestCopy(state, 'app-b', 'http://localhost:3000', () => ask(false))).resolves.toBe(false);
    await expect(approveTestCopy(state, 'app-a', 'http://localhost:3001', () => ask(false))).resolves.toBe(false);
    await expect(approveTestCopy(state, 'app-a', undefined, () => ask(true))).resolves.toBe(true);
    await expect(approveTestCopy(state, 'app-a', undefined, () => ask(false))).resolves.toBe(true);
    await expect(approveTestCopy(state, 'app-a', 'http://localhost:3002', () => ask(false))).resolves.toBe(false);
    expect(prompts).toBe(6);
  });
});
