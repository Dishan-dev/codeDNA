import { describe, expect, it } from 'vitest';
import { analyzeRepository, buildRepoBundle, featureSlug as coreSlug } from '@codedna/core';
import type { QaReport } from '@codedna/shared';
import { loadFixture } from '../../../packages/core/fixtures/load.js';
import { cliCommand, DEFAULT_COMMAND, featureSlug, flowTree, healthSummary, isMain, serverUrlFrom, shellQuote } from './model.js';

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
    expect(flows.find((flow) => flow.feature.id === first!.feature.id)?.health).toBe('works');
    expect(flows.find((flow) => flow.feature.id === second!.feature.id)?.health).toBe('broken');
    const part = flowTree(shop.features, report).find((item) => item.flows.some((flow) => flow.feature.id === second!.feature.id))!;
    expect(part.flows[0]?.health).toBe('broken');
    expect(healthSummary(flowTree(shop.features, report))).toMatch(/1 broken · 1 work$/);
    expect(healthSummary(flowTree(shop.features))).toMatch(/flows? · not tested yet$/);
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
