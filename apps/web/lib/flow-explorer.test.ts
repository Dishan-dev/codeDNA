import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QaReport, RepoBundle } from '@codedna/shared';
import { fitView, forksOf, holderOf, laneOf, layoutFlow, revealView } from './flow-explorer';
import { flowTrip } from './flow-model';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const feature = (title: string) => bundle.features.find((item) => item.title === title)!;

describe('flow map layout', () => {
  it('puts each stop in its lane and each gate where its check runs, one column each, in traced order', () => {
    const trip = flowTrip(feature('Place order'));
    const map = layoutFlow(trip, 'overview');
    expect(map.nodes.map((node) => node.lane)).toEqual(['screen', 'server', 'server', 'database', 'server', 'server', 'database', 'database', 'server', 'server', 'server']);
    expect(trip.items[4]).toMatchObject({ type: 'gate', label: 'Signed in?' });
    expect(trip.items[6]).toMatchObject({ type: 'gate', unknown: true });
    // Columns only move right, so the reading order is the traced order.
    const xs = map.nodes.map((node) => node.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(laneOf(trip.items, 0)).toBe('screen');
  });

  it('joins only items that follow each other on the traced path: no extra or skipped arrows', () => {
    const trip = flowTrip(feature('Place order'));
    const map = layoutFlow(trip, 'detail');
    expect(map.edges.map((edge) => [edge.from, edge.to])).toEqual(trip.items.slice(1).map((_, index) => [index, index + 1]));
    expect(map.end).toBeUndefined();
  });

  it('collapses lanes nothing in the flow runs in, and marks where a limit stopped CodeDNA', () => {
    const exportOrders = feature('Export orders');
    const map = layoutFlow(flowTrip(exportOrders), 'overview', true);
    expect(map.lanes.map((lane) => [lane.layer, lane.empty])).toEqual([
      ['screen', false],
      ['server', true],
      ['database', true],
    ]);
    expect(map.end).toBeDefined();
    expect(map.width).toBeGreaterThan(map.end!.x + map.end!.w);
  });
});

describe('data on the arrows', () => {
  it('carries field names only where the code shows them', () => {
    const trip = flowTrip(feature('Place order'));
    const data = [...trip.data.entries()].map(([from, item]) => [trip.links.get(from), item.fields]);
    expect(data).toEqual([
      ['sends: productId, quantity', ['productId', 'quantity']],
      ['saves: userId, productId, quantity', ['userId', 'productId', 'quantity']],
    ]);
    // Arrows that only say "calls" or "answers" carry no data.
    for (const [from] of trip.links) if (!trip.data.has(from)) expect(trip.links.get(from)).not.toMatch(/^(sends|saves): \w/);
  });

  it('adds what the last test really sent, kept apart from what the code shows', () => {
    const place = feature('Place order');
    const request = place.steps.find((step) => step.stage === 'request')!;
    const report = { suites: [{ runner: 'flows', checks: [{ id: 'x', title: 'Place order', status: 'passed', featureId: place.id, caseKind: 'happy-path', steps: [{ kind: 'request', label: 'Send', status: 'passed', http: { method: 'POST', url: '/checkout', status: 200, sent: ['productId', 'quantity', 'coupon'] }, featureStepId: request.id }] }] }] } as unknown as QaReport;
    expect(flowTrip(place, report).data.get(0)).toEqual({ fields: ['productId', 'quantity'], more: false, tested: ['productId', 'quantity', 'coupon'] });
  });
});

describe('branches', () => {
  it('lists the ways each check in the code can go, with the one shown and the usual one', () => {
    const place = feature('Place order');
    const trip = flowTrip(place);
    const forks = forksOf(place, trip, {});
    const summary = [...forks.entries()].map(([index, list]) => [index, list.map((fork) => `${fork.condition}: ${fork.ways.map((way) => `${way.label}${way.chosen ? '*' : ''}${way.usual ? '^' : ''} → ${way.next?.title ?? '-'}`).join(' | ')}`)]);
    expect(summary).toEqual([
      [2, ['!token: Yes → Stops early and gives back null | No*^ → Reads session from the database']],
      [4, ['!session: Yes → Sends you to /login | No*^ → Checks the data with OrderSchema']],
      [5, ['!parsed.success: Yes → Sends back an answer | No*^ → Saves a new order']],
    ]);
  });

  it('follows the other way only through the code’s own steps, and labels the arrow after a failed check', () => {
    const place = feature('Place order');
    const branch = place.branches.find((item) => item.condition.includes('!session'))!;
    const yes = branch.outcomes.find((outcome) => outcome.label === 'Yes')!;
    const trip = flowTrip(place, undefined, { [branch.id]: yes.id });
    const steps = trip.items.flatMap((item) => (item.type === 'stop' ? item.steps.map((step) => step.title) : [`gate: ${item.label}`]));
    expect(steps.slice(-2)).toEqual(['gate: Signed in?', 'Sends you to /login']);
    expect(steps).not.toContain('Saves a new order');
    expect(trip.links.get(trip.items.length - 2)).toBe('no, takes the exit');
    expect(forksOf(place, trip, { [branch.id]: yes.id }).get(4)?.[0]?.ways.find((way) => way.chosen)).toMatchObject({ label: 'Yes', usual: false });
  });

  it('finds the item that holds a step, and keeps the database rules apart from the save they guard', () => {
    const place = feature('Place order');
    const trip = flowTrip(place);
    const save = place.steps.find((step) => step.title === 'Saves a new order')!;
    expect(trip.items[holderOf(trip.items, save.id)]).toMatchObject({ type: 'stop', layer: 'database' });
    const rules = trip.items.find((item) => item.type === 'gate' && item.unknown)!;
    expect(holderOf(trip.items, rules.type === 'gate' ? rules.step.id : '')).toBe(trip.items.indexOf(rules));
    expect(holderOf(trip.items, 'nope')).toBe(-1);
  });
});

describe('camera', () => {
  it('fits the whole map, never larger than life', () => {
    expect(fitView({ width: 400, height: 200 }, { width: 1000, height: 600 })).toMatchObject({ k: 1 });
    const wide = fitView({ width: 4000, height: 500 }, { width: 832, height: 532 }, 0.1);
    expect(wide.k).toBeCloseTo(0.2, 2);
    expect(wide.x).toBeCloseTo((832 - 4000 * wide.k) / 2, 3);
  });

  it('moves only when the picked stop is out of sight', () => {
    const view = { x: 0, y: 0, k: 1 };
    const box = { width: 800, height: 500 };
    expect(revealView(view, { x: 200, y: 100, w: 180, h: 70 }, box)).toEqual(view);
    const moved = revealView(view, { x: 1400, y: 100, w: 180, h: 70 }, box);
    expect(moved.x).toBe(400 - 1490);
    expect(moved.y).toBe(0);
  });
});
