import { describe, expect, it } from 'vitest';
import { analyzeRepository, buildRepoBundle, featureSlug as coreSlug } from '@codedna/core';
import type { QaReport } from '@codedna/shared';
import { loadFixture } from '../../../packages/core/fixtures/load.js';
import { cliCommand, DEFAULT_COMMAND, failurePlace, featureSlug, flowTree, healthSummary, isMain, problemsFrom, serverUrlFrom, shellQuote } from './model.js';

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
    expect(healthSummary(flowTree(shop.features, report))).toMatch(/1 broken · 1 reachable$/);
    expect(healthSummary(flowTree(shop.features))).toMatch(/flows? · not tested yet$/);
  });

  it('marks checkout as working when its happy-path check passes', () => {
    const order = shop.features.find((item) => item.title === 'Place order')!;
    const report = { suites: [{ runner: 'flows', checks: [{ id: `flow:${order.id}:happy-path`, status: 'passed' }] }] } as QaReport;
    expect(flowTree([order], report)[0]?.flows[0]?.health).toBe('works');
  });

  it('includes navigation and secondary buttons in the Testing panel', () => {
    const everyControl = flowTree(shop.features, undefined, true).flatMap((part) => part.flows);
    expect(everyControl.some(({ feature }) => feature.entryKind === 'link')).toBe(true);
    expect(everyControl.some(({ feature }) => feature.entryKind === 'event-handler' && feature.importance === 'detail')).toBe(true);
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
    expect(problems[0]!.message).toBe('Broken: journey “Place order” on /checkout. The server answered 500.');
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

  it('uses the published package unless a command is set', () => {
    expect(cliCommand(undefined)).toBe(DEFAULT_COMMAND);
    expect(cliCommand('  ')).toBe(DEFAULT_COMMAND);
    expect(cliCommand('codedna')).toBe('codedna');
  });
});
