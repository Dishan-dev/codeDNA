import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QaReport, QaStepResult, RepoBundle } from '@codedna/shared';
import { buildReplay, reachedBy, replayableChecks } from './qa-replay';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const place = bundle.features.find((feature) => feature.title === 'Place order')!;
const step = (title: string) => place.steps.find((item) => item.title === title)!;

function report(checks: { id: string; status: 'passed' | 'failed'; steps: QaStepResult[] }[]): QaReport {
  return {
    suites: [{ runner: 'flows', title: 'Flows', status: 'failed', startedAt: '', durationMs: 0, checks: checks.map((check) => ({ ...check, title: 'Place order', featureId: place.id, caseKind: 'happy-path' })) }],
  } as unknown as QaReport;
}

const happy: QaStepResult[] = [
  { kind: 'open', label: 'Open /checkout', status: 'passed' },
  { kind: 'press', label: 'Press “Place order”', status: 'passed', featureStepId: place.steps[0]!.id },
  { kind: 'request', label: 'Send the form', status: 'passed', featureStepId: step('Sends the data to the server').id, http: { method: 'POST', url: '/checkout', status: 200, sent: ['productId', 'quantity'] } },
  { kind: 'server', label: 'Server saved it', status: 'passed', featureStepId: step('Saves a new order').id },
];
const refused: QaStepResult[] = [
  { kind: 'open', label: 'Open /checkout', status: 'passed' },
  { kind: 'request', label: 'Send an empty form', status: 'passed', featureStepId: step('Sends the data to the server').id, http: { method: 'POST', url: '/checkout', status: 200, sent: [] } },
  { kind: 'result', label: 'The server refused it', status: 'failed', featureStepId: step('Sends back an answer').id, detail: 'It accepted empty data.' },
  { kind: 'result', label: 'Show the order', status: 'skipped' },
];

describe('replaying a test run on the map', () => {
  it('places only the steps the run tied to the code, and follows the run along the trip', () => {
    const qa = report([{ id: 'happy', status: 'passed', steps: happy }]);
    expect(replayableChecks(qa).map((item) => item.check.id)).toEqual(['happy']);
    const replay = buildReplay(bundle.features, qa, 'happy')!;
    // "Open /checkout" has no step in the code, so it isn't put on the map.
    expect(replay.frames[0]).not.toHaveProperty('item');
    expect(replay.frames.slice(1).map((frame) => replay.trip.items[frame.item!]?.type === 'stop' && (replay.trip.items[frame.item!] as { layer: string }).layer)).toEqual(['screen', 'screen', 'database']);
    expect(reachedBy(replay, 0)).toBe(-1);
    expect(reachedBy(replay, 3)).toBe(replay.frames[3]!.item);
    // The fields the run really sent ride on the first arrow.
    expect(replay.trip.data.get(0)?.tested).toEqual(['productId', 'quantity']);
    expect(replay.failedAt).toBeUndefined();
  });

  it('follows the way the run took at a check, and stops where it broke', () => {
    const replay = buildReplay(bundle.features, report([{ id: 'empty', status: 'failed', steps: refused }]), 'empty')!;
    const titles = replay.trip.items.flatMap((item) => (item.type === 'stop' ? item.steps.map((entry) => entry.title) : []));
    expect(titles).toContain('Sends back an answer');
    expect(titles).not.toContain('Saves a new order');
    expect(replay.failedAt).toBe(2);
    expect(replay.frames[2]!.item).toBeGreaterThan(0);
    // A step after the failure never ran, so it doesn't move the run forward.
    expect(reachedBy(replay, 3)).toBe(reachedBy(replay, 2));
    expect(buildReplay(bundle.features, report([]), 'nope')).toBeUndefined();
  });
});
