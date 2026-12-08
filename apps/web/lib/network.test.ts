import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RepoBundle } from '@codedna/shared';
import { buildNetwork, layoutNetwork, LINE_GAP, lineColors, lineOffset, needsOverview, networkParts, partMap, reach, stationsAt, trackPath, trackPoints } from './network';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const net = buildNetwork(bundle);
const line = (title: string) => net.lines.find((item) => item.feature.title === title)!;
const station = (id: string) => net.stations.find((item) => item.id === id)!;

describe('the app as a transit map', () => {
  const crowdedLines = Array.from({ length: 48 }, (_, index) => ({
    ...net.lines[index % net.lines.length]!,
    index,
    feature: { ...net.lines[index % net.lines.length]!.feature, id: `large-${index}`, section: `Part ${Math.floor(index / 12)}` },
  }));

  it('opens crowded graphs as parts, and preserves line identity when focusing', () => {
    const crowded = layoutNetwork(crowdedLines);
    expect(needsOverview(net.lines)).toBe(false);
    expect(needsOverview(crowded.lines)).toBe(true);
    const parts = networkParts(crowded);
    expect(parts).toHaveLength(4);
    expect(parts.every((part) => part.lines.length === 12)).toBe(true);
    const focused = layoutNetwork([crowdedLines[20]!]);
    expect(focused.lines[0]).toBe(crowdedLines[20]);
    expect(focused.stations.every((item) => item.lines.length === 1 && item.lines[0] === 'large-20')).toBe(true);
    expect(new Set(focused.stations.map((item) => item.id))).toEqual(new Set(crowdedLines[20]!.visits));
    expect(focused.height).toBeLessThan(crowded.height);
    // Focusing must not mutate the full map's stations, coverage or membership.
    expect(crowded.stations.some((item) => item.lines.length > 6)).toBe(true);
  });

  it('reserves room for tall interchanges, labels and every parallel track on large graphs', () => {
    const crowded = layoutNetwork(crowdedLines);
    for (const a of crowded.stations) for (const b of crowded.stations) {
      if (a.col !== b.col || a.y >= b.y) continue;
      const bottom = a.y + 13 + (a.lines.length - 1) * LINE_GAP / 2 + 64;
      const nextTop = b.y - 13 - (b.lines.length - 1) * LINE_GAP / 2;
      expect(bottom, `${a.id} overlaps ${b.id}`).toBeLessThan(nextTop);
    }
    const byId = new Map(crowded.stations.map((item) => [item.id, item]));
    for (const track of crowded.tracks) for (const id of track.lines) {
      for (const point of trackPoints(byId.get(track.a)!, byId.get(track.b)!, track, lineOffset(track, id))) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThan(crowded.width);
        expect(point.y).toBeLessThan(crowded.height);
      }
    }
  });

  it('makes one line per flow and one station per file or kind of data, shared files as interchanges', () => {
    expect(net.lines.map((item) => item.feature.title).sort()).toEqual(['Apply coupon', 'Export orders', 'Place order', 'Save to favorites']);
    expect(line('Place order').visits).toEqual(['screen:components/order-form.tsx', 'server:app/actions/orders.ts', 'server:lib/auth.ts', 'database:session', 'server:app/actions/orders.ts', 'database:order', 'server:app/actions/orders.ts', 'server:lib/notify.ts', 'server:app/actions/orders.ts']);
    const form = station('screen:components/order-form.tsx');
    expect(form.lines.map((id) => bundle.features.find((feature) => feature.id === id)!.title)).toEqual(expect.arrayContaining(['Place order', 'Apply coupon']));
    expect(form.lines).toHaveLength(2);
    expect(station('database:order')).toMatchObject({ layer: 'database', label: 'Order data', path: 'app/actions/orders.ts' });
    // Every station is in its zone.
    for (const item of net.stations) {
      const zone = net.zones.find((entry) => entry.layer === item.layer)!;
      expect(item.y).toBeGreaterThan(zone.top);
      expect(item.y).toBeLessThan(zone.top + zone.height);
    }
  });

  it('joins only stations that follow each other in a traced flow', () => {
    const real = new Set(net.lines.flatMap((item) => item.visits.slice(1).map((to, at) => [item.visits[at]!, to].sort().join('|'))));
    expect(net.tracks.map((track) => track.id).sort()).toEqual([...real].sort());
    // Each track lists exactly the lines that really run along it.
    for (const track of net.tracks)
      for (const id of track.lines) {
        const visits = net.lines.find((item) => item.feature.id === id)!.visits;
        expect(visits.some((to, at) => at > 0 && [visits[at - 1], to].sort().join('|') === track.id)).toBe(true);
      }
    // No two stations share a place.
    expect(new Set(net.stations.map((item) => `${item.x},${item.y}`)).size).toBe(net.stations.length);
  });

  it('puts each check on the stretch where it runs', () => {
    const order = line('Place order');
    const signIn = net.barriers.find((barrier) => barrier.featureId === order.feature.id && barrier.gate.label === 'Signed in?')!;
    expect(signIn).toMatchObject({ from: 'database:session', to: 'server:app/actions/orders.ts' });
    const rules = net.barriers.filter((barrier) => barrier.featureId === order.feature.id && barrier.gate.unknown);
    expect(rules.map((barrier) => [barrier.from, barrier.to])).toEqual([['server:app/actions/orders.ts', 'database:order']]);
  });

  it('turns only in the gutters between columns, with 45° corners, and sends long jumps along a channel', () => {
    const jump = net.tracks.find((track) => track.id === 'database:order|server:app/actions/orders.ts')!;
    expect(jump.route).toBe('channel');
    for (const track of net.tracks)
      for (const id of track.lines) {
        const d = trackPath(station(track.a), station(track.b), track, lineOffset(track, id));
        const points = [...d.matchAll(/[ML] ([\d.-]+) ([\d.-]+)/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
        for (let at = 1; at < points.length; at++) {
          const [dx, dy] = [Math.abs(points[at]!.x - points[at - 1]!.x), Math.abs(points[at]!.y - points[at - 1]!.y)];
          // Every piece is across, up and down, or at 45°.
          expect(dx < 0.02 || dy < 0.02 || Math.abs(dx - dy) < 0.05).toBe(true);
        }
        // A track never runs through a station it doesn't stop at.
        for (const other of net.stations) {
          if (other.id === track.a || other.id === track.b) continue;
          for (let at = 1; at < points.length; at++) {
            const [p, q] = [points[at - 1]!, points[at]!];
            const near = Math.abs(p.y - q.y) < 0.02 ? Math.abs(other.y - p.y) < 10 && other.x > Math.min(p.x, q.x) && other.x < Math.max(p.x, q.x) : Math.abs(p.x - q.x) < 0.02 ? Math.abs(other.x - p.x) < 10 && other.y > Math.min(p.y, q.y) && other.y < Math.max(p.y, q.y) : false;
            expect(near, `${track.id} crosses ${other.id}`).toBe(false);
          }
        }
      }
    expect(lineOffset({ lines: ['a', 'b'] }, 'a')).toBeLessThan(0);
    expect(lineOffset({ lines: ['a'] }, 'a')).toBe(0);
  });

  it('knows how far a visitor gets, and keeps colours steady across pages', () => {
    const order = line('Place order');
    const at = reach(order, { kind: 'visitor' })!;
    expect(order.trip.items[at]).toMatchObject({ type: 'gate', label: 'Signed in?' });
    expect(reach(order, { kind: 'signed-in' })).toBeUndefined();
    expect(reach(line('Save to favorites'), { kind: 'visitor' })).toBeUndefined();
    const colors = lineColors(bundle);
    for (const item of net.lines) expect(colors.get(item.feature.id)).toEqual({ color: item.color, code: item.code });
    expect(stationsAt(net, 'app/actions/favorites.ts:6').map((item) => item.id)).toEqual(['server:app/actions/favorites.ts']);
  });
});

describe('the big-picture map', () => {
  const parts = networkParts(net);
  const map = partMap(parts);

  it('draws one line per part, through the zones it has stations in', () => {
    expect(map.rows.map((row) => row.title)).toEqual(parts.map((part) => part.title));
    for (const [index, row] of map.rows.entries()) {
      const part = parts[index]!;
      expect(row.flows).toBe(part.lines.length);
      expect(row.counts.screen + row.counts.server + row.counts.database).toBe(part.stations.length);
      expect(row.from).toBeLessThan(row.to);
      for (const layer of ['screen', 'server', 'database'] as const) {
        if (!row.counts[layer]) continue;
        expect(map.zoneX[layer]).toBeGreaterThan(row.from);
        expect(map.zoneX[layer]).toBeLessThan(row.to);
      }
    }
    expect(map.height).toBeGreaterThan(map.rows.at(-1)!.y);
  });

  it('joins parts at the files they share, and only those, a few per zone', () => {
    for (const change of map.interchanges) {
      expect(change.ys.length).toBeGreaterThan(1);
      expect(change.parts.length).toBe(change.ys.length);
      for (const title of change.parts) expect(parts.find((part) => part.title === title)!.stations.some((station) => station.id === change.id)).toBe(true);
      // It sits on every line it joins, inside its own zone.
      for (const y of change.ys) {
        const row = map.rows.find((item) => item.y === y)!;
        expect(change.x).toBeGreaterThan(row.from);
        expect(change.x).toBeLessThan(row.to);
      }
      expect(change.x).toBeGreaterThan(map.zoneX[change.layer]);
    }
    expect(map.interchanges.length).toBeLessThanOrEqual(8);
    for (const layer of ['screen', 'server', 'database'] as const) expect(map.interchanges.filter((item) => item.layer === layer).length).toBeLessThanOrEqual(4);
    expect(map.interchanges.map((item) => item.n)).toEqual(map.interchanges.map((_, index) => index + 1));
  });

  it('stays readable for a big app: many parts, still a few interchanges', () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ ...parts[index % parts.length]!, title: `Part ${index + 1}` }));
    const big = partMap(many);
    expect(big.rows).toHaveLength(14);
    expect(big.interchanges.length).toBeLessThanOrEqual(8);
    expect(new Set(big.rows.map((row) => row.y)).size).toBe(14);
  });
});
