import type { StepCoverage } from '@codedna/learn-ui';
import type { Feature, QaReport, RepoBundle } from '@codedna/shared';
import { filePurpose, flowTrip, type FlowTrip, type Layer, type TripGate, type TripStop } from './flow-model';
import { isMain, uniqueFlows } from './flows';

/**
 * The whole app as a transit map. Every flow is a line; every file it runs through, and every kind
 * of data it reads or saves, is a station; a station two flows share is an interchange. Tracks join
 * only stations that follow each other in a traced flow, so the map never draws a connection the
 * code doesn't show. Checks sit on the track where they run, as barriers.
 */

/** Line colours (RGB channels). Kept clear of the signal yellow, the check orange and the red and green of test results. */
export const LINE_COLORS = ['56 189 248', '244 114 182', '167 139 250', '45 212 191', '203 213 225', '129 140 248'] as const;

export const ZONES: Layer[] = ['screen', 'server', 'database'];
export const COL_W = 280;
export const ROW_H = 112;
/** Room above a zone's first row, for its name and for tracks that jump over stations. */
const ZONE_HEAD = 34;
/** Where a station sits inside its row (its name goes under it). */
const DOT_Y = 24;
const LEFT = 140;
const RIGHT = 140;
/** Space between lines that share a track. */
export const LINE_GAP = 7;

export interface NetLine {
  feature: Feature;
  trip: FlowTrip;
  /** RGB channels. */
  color: string;
  /** One or two letters for the line's badge. */
  code: string;
  index: number;
  /** Stations in the order the flow visits them; a station can come back. */
  visits: string[];
  /** The trip item behind each visit. */
  items: number[];
}

export interface Station {
  id: string;
  layer: Layer;
  label: string;
  /** The file, or for data, the file that reads or saves it. */
  path: string;
  /** For data stations: the kind of data, e.g. "order". */
  table?: string;
  col: number;
  row: number;
  x: number;
  y: number;
  /** Feature ids of the lines that stop here, in line order. */
  lines: string[];
  /** Every trip stop behind this station, per line. */
  stops: { featureId: string; item: number; stop: TripStop }[];
  unknown: number;
}

export interface Track {
  id: string;
  a: string;
  b: string;
  /** Feature ids of the lines that run along it, in line order. */
  lines: string[];
  /** Straight across, a turn in the gutter between two columns, or a long jump along a channel. */
  route: 'straight' | 'gutter' | 'channel';
  /** The gutters (in columns, e.g. 1.5) where it turns. */
  gutters: number[];
  /** Where it runs in each gutter, its lane included. */
  gx?: number[];
  /** Where a channel track runs. */
  cy: number;
}

export interface Barrier {
  featureId: string;
  gate: TripGate;
  item: number;
  /** The station before the check; none when it runs before the flow starts (middleware, layout). */
  from?: string;
  to?: string;
  x: number;
  y: number;
}

export interface Zone {
  layer: Layer;
  top: number;
  height: number;
  rows: number;
}

export interface Network {
  lines: NetLine[];
  stations: Station[];
  tracks: Track[];
  barriers: Barrier[];
  zones: Zone[];
  width: number;
  height: number;
}

/** Large networks open as parts, before drawing their individual flows. */
export function needsOverview(lines: readonly NetLine[]): boolean {
  const visits = new Map<string, number>();
  for (const line of lines) for (const id of new Set(line.visits)) visits.set(id, (visits.get(id) ?? 0) + 1);
  return lines.length > 8 || visits.size > 28 || [...visits.values()].some((count) => count > 6);
}

export interface NetworkPart {
  title: string;
  lines: NetLine[];
  stations: Station[];
}

/** Group without recolouring or renumbering lines when the map is narrowed. */
export function networkParts(network: Network): NetworkPart[] {
  const parts = new Map<string, NetLine[]>();
  for (const line of network.lines) {
    const title = line.feature.section ?? line.feature.area ?? 'Your app';
    parts.set(title, [...(parts.get(title) ?? []), line]);
  }
  return [...parts].map(([title, lines]) => {
    const ids = new Set(lines.flatMap((line) => line.visits));
    return { title, lines, stations: network.stations.filter((station) => ids.has(station.id)) };
  });
}

/** "Saves a new order" → "order"; undefined when the step doesn't name what it touches. */
export function tableOf(stop: TripStop): string | undefined {
  for (const step of stop.steps) {
    const match = /^(?:Saves|Reads|Updates|Deletes|Removes|Changes|Counts|Finds|Gets|Creates|Upserts) (?:a new |an |a |the |all |many |some )?([A-Za-z][\w-]*)/.exec(step.title);
    if (match && !/^(?:data|the|from|it)$/i.test(match[1]!)) return match[1]!.toLowerCase();
  }
  return undefined;
}

/** The station a stop belongs to: its file, or for the database the kind of data. */
export function stationKey(stop: TripStop): string {
  if (stop.layer === 'database') {
    const table = tableOf(stop);
    return table ? `database:${table}` : `database:${stop.path}`;
  }
  return `${stop.layer}:${stop.path}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Badge letters: the first letter of each line, with a number where two lines share one. */
function codes(features: Feature[]): string[] {
  const first = features.map((feature) => (/[A-Za-z0-9]/.exec(feature.title)?.[0] ?? '?').toUpperCase());
  return first.map((letter, index) => (first.filter((other) => other === letter).length > 1 ? `${letter}${first.slice(0, index + 1).filter((other) => other === letter).length}` : letter));
}

/** The main flows of the app, each with its trip; the longest goes first so it lays out straightest. */
export function networkLines(bundle: Pick<RepoBundle, 'features'>, report?: Pick<QaReport, 'suites'>): NetLine[] {
  const flows = uniqueFlows(bundle.features.filter(isMain)).map((item) => item.feature);
  const letters = codes(flows);
  const lines = flows.map((feature, index) => {
    const trip = flowTrip(feature, report);
    const visits: string[] = [];
    const items: number[] = [];
    trip.items.forEach((item, at) => {
      if (item.type !== 'stop') return;
      const key = stationKey(item);
      if (visits[visits.length - 1] === key) return;
      visits.push(key);
      items.push(at);
    });
    return { feature, trip, color: LINE_COLORS[index % LINE_COLORS.length]!, code: letters[index]!, index, visits, items };
  });
  return lines;
}

/** Lay the network out: zones top to bottom, each line moving right as it goes, shared stations once. */
export function layoutNetwork(lines: NetLine[]): Network {
  const stations = new Map<string, Station>();
  const order = [...lines].sort((a, b) => b.visits.length - a.visits.length || a.index - b.index);
  // Each line keeps its own row in every zone, so lines run side by side instead of crossing.
  const lineRow = new Map(order.map((line, at) => [line.feature.id, at]));
  for (const line of order) {
    let cursor = -1;
    line.visits.forEach((key, visit) => {
      const stop = line.trip.items[line.items[visit]!] as TripStop;
      let station = stations.get(key);
      if (!station) {
        const table = stop.layer === 'database' ? tableOf(stop) : undefined;
        station = {
          id: key,
          layer: stop.layer,
          label: stop.layer === 'database' ? (table ? `${capital(table)} data` : stop.purpose) : filePurpose(stop.path, stop.layer),
          path: stop.path,
          ...(table ? { table } : {}),
          col: cursor + 1,
          row: lineRow.get(line.feature.id)!,
          x: 0,
          y: 0,
          lines: [],
          stops: [],
          unknown: 0,
        };
        stations.set(key, station);
      }
      cursor = Math.max(cursor, station.col);
      if (!station.lines.includes(line.feature.id)) station.lines.push(line.feature.id);
      station.stops.push({ featureId: line.feature.id, item: line.items[visit]!, stop });
      station.unknown += stop.unknown;
    });
  }
  // Rows nobody uses in a zone close up, keeping the lines' order.
  for (const layer of ZONES) {
    const inZone = [...stations.values()].filter((station) => station.layer === layer);
    const used = [...new Set(inZone.map((station) => station.row))].sort((x, y) => x - y);
    for (const station of inZone) station.row = used.indexOf(station.row);
  }
  // Lines in their own order at each station and track, so parallel lines keep their places.
  const rank = new Map(lines.map((line) => [line.feature.id, line.index]));
  for (const station of stations.values()) station.lines.sort((a, b) => rank.get(a)! - rank.get(b)!);

  const tracks = new Map<string, Track>();
  for (const line of lines)
    for (let at = 1; at < line.visits.length; at++) {
      const [a, b] = [line.visits[at - 1]!, line.visits[at]!].sort() as [string, string];
      const id = `${a}|${b}`;
      let track = tracks.get(id);
      if (!track) {
        const [sa, sb] = [stations.get(a)!, stations.get(b)!];
        const span = Math.abs(sa.col - sb.col);
        const route: Track['route'] = sa.layer === sb.layer && sa.row === sb.row && span === 1 ? 'straight' : span > 1 ? 'channel' : 'gutter';
        tracks.set(id, (track = { id, a, b, lines: [], route, gutters: [], cy: 0 }));
      }
      if (!track.lines.includes(line.feature.id)) track.lines.push(line.feature.id);
    }
  // Turns happen in the gutters between columns, where no station stands; long jumps run in the
  // channel above a zone. Tracks that share a gutter or a channel each get their own lane.
  const gutterUse = new Map<number, Track[]>();
  const channelUse = new Map<number, Track[]>();
  for (const track of tracks.values()) {
    track.lines.sort((a, b) => rank.get(a)! - rank.get(b)!);
    const [sa, sb] = [stations.get(track.a)!, stations.get(track.b)!];
    const s = Math.sign(sb.col - sa.col) || 1;
    if (track.route === 'gutter') track.gutters = [sa.col === sb.col ? sa.col + 0.5 : (sa.col + sb.col) / 2];
    if (track.route === 'channel') track.gutters = [sa.col + s * 0.5, sb.col - s * 0.5];
    for (const gutter of track.gutters) gutterUse.set(gutter, [...(gutterUse.get(gutter) ?? []), track]);
    if (track.route === 'channel') {
      const boundary = Math.max(ZONES.indexOf(sa.layer), ZONES.indexOf(sb.layer));
      channelUse.set(boundary, [...(channelUse.get(boundary) ?? []), track]);
    }
  }
  // Reserve the full width of each parallel bundle, plus a gap. Fixed lanes overlapped as
  // soon as a service was used by more than a few flows.
  const band = (track: Track) => Math.max(3 * LINE_GAP, (track.lines.length + 1) * LINE_GAP);
  const gutterWidth = (gutter: number) => (gutterUse.get(gutter) ?? []).reduce((sum, track) => sum + band(track), 0);
  const maxCol = Math.max(0, ...[...stations.values()].map((station) => station.col));
  const columns = [LEFT];
  for (let col = 0; col <= maxCol; col++) columns.push(columns[col]! + Math.max(COL_W, 248 + gutterWidth(col + 0.5)));

  const zones: Zone[] = [];
  let top = 0;
  for (const [index, layer] of ZONES.entries()) {
    const inZone = [...stations.values()].filter((station) => station.layer === layer);
    const rows = Math.max(0, ...inZone.map((station) => station.row + 1));
    let channelY = top + ZONE_HEAD;
    for (const track of channelUse.get(index) ?? []) {
      track.cy = channelY + band(track) / 2;
      channelY += band(track);
    }
    let rowY = channelY + 12;
    for (let row = 0; row < rows; row++) {
      const onRow = inZone.filter((station) => station.row === row);
      const span = Math.max(0, ...onRow.map((station) => (station.lines.length - 1) * LINE_GAP));
      for (const station of onRow) {
        station.x = columns[station.col]!;
        station.y = rowY + DOT_Y + span / 2;
      }
      rowY += ROW_H + span;
    }
    const height = Math.max(48, rowY - top);
    zones.push({ layer, top, height, rows });
    top += height;
  }

  const gutterX = new Map<string, number>();
  for (const [gutter, using] of gutterUse) {
    let x = (columns[Math.floor(gutter)]! + columns[Math.ceil(gutter)]!) / 2 - gutterWidth(gutter) / 2;
    for (const track of using) {
      gutterX.set(`${track.id}@${gutter}`, x + band(track) / 2);
      x += band(track);
    }
  }
  for (const track of tracks.values()) track.gx = track.gutters.map((gutter) => gutterX.get(`${track.id}@${gutter}`)!);

  const network = { lines, stations: [...stations.values()], tracks: [...tracks.values()], barriers: [] as Barrier[], zones, width: 0, height: top };
  for (const line of lines) {
    const seen = new Map<string, number>();
    line.trip.items.forEach((item, at) => {
      if (item.type !== 'gate') return;
      const before = [...line.items].reverse().find((index) => index < at);
      const after = line.items.find((index) => index > at);
      const from = before !== undefined ? line.visits[line.items.indexOf(before)] : undefined;
      const to = after !== undefined ? line.visits[line.items.indexOf(after)] : undefined;
      const [sa, sb] = [from ? stations.get(from) : undefined, to ? stations.get(to) : undefined];
      // Several checks on one stretch spread out along it.
      const key = `${from}|${to}`;
      const nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      let point: Point;
      const track = sa && sb ? tracks.get([sa.id, sb.id].sort().join('|')) : undefined;
      if (sa && sb && track) {
        const points = trackPoints(stations.get(track.a)!, stations.get(track.b)!, track, lineOffset(track, line.feature.id));
        point = pointAlong(points, 0.5 + (nth ? (nth % 2 ? 0.15 : -0.15) * Math.ceil(nth / 2) : 0));
      } else {
        const station = sb ?? sa!;
        point = { x: station.x + (sb ? -48 - nth * 24 : 48 + nth * 24), y: station.y };
      }
      network.barriers.push({ featureId: line.feature.id, gate: item, item: at, ...(from ? { from } : {}), ...(to ? { to } : {}), x: point.x, y: point.y });
    });
  }
  network.width = Math.max(columns[maxCol]! + RIGHT, ...network.tracks.flatMap((track) => (track.gx ?? []).map((x) => x + band(track) / 2 + 24)));
  return network;
}

interface Point {
  x: number;
  y: number;
}

/**
 * The corners of one line's way along a track, from station `a` to station `b`: straight across,
 * through the gutter between their columns, or up into the channel and along it. `offset` moves
 * the line aside where several share the track.
 */
export function trackPoints(a: Station, b: Station, track: Pick<Track, 'route' | 'gx' | 'cy'>, offset = 0): Point[] {
  const [ya, yb] = [a.y + offset, b.y + offset];
  if (track.route === 'straight') return [{ x: a.x, y: ya }, { x: b.x, y: yb }];
  const [g1, g2] = [(track.gx?.[0] ?? (a.x + b.x) / 2) + offset, (track.gx?.[1] ?? 0) + offset];
  if (track.route === 'gutter')
    return [
      { x: a.x, y: ya },
      { x: g1, y: ya },
      { x: g1, y: yb },
      { x: b.x, y: yb },
    ];
  const cy = track.cy + offset;
  return [
    { x: a.x, y: ya },
    { x: g1, y: ya },
    { x: g1, y: cy },
    { x: g2, y: cy },
    { x: g2, y: yb },
    { x: b.x, y: yb },
  ];
}

/** Draw corners cut at 45°, the way transit maps turn. */
export function chamfered(points: Point[], radius = 12): string {
  const clean = points.filter((point, at) => at === 0 || Math.abs(point.x - points[at - 1]!.x) + Math.abs(point.y - points[at - 1]!.y) > 0.01);
  const round = (value: number) => Math.round(value * 100) / 100;
  let d = `M ${round(clean[0]!.x)} ${round(clean[0]!.y)}`;
  for (let at = 1; at < clean.length - 1; at++) {
    const [p, c, n] = [clean[at - 1]!, clean[at]!, clean[at + 1]!];
    const [inLen, outLen] = [Math.hypot(c.x - p.x, c.y - p.y), Math.hypot(n.x - c.x, n.y - c.y)];
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const before = { x: c.x - ((c.x - p.x) / inLen) * r, y: c.y - ((c.y - p.y) / inLen) * r };
    const after = { x: c.x + ((n.x - c.x) / outLen) * r, y: c.y + ((n.y - c.y) / outLen) * r };
    d += ` L ${round(before.x)} ${round(before.y)} L ${round(after.x)} ${round(after.y)}`;
  }
  const last = clean[clean.length - 1]!;
  return `${d} L ${round(last.x)} ${round(last.y)}`;
}

/** The point a share of the way along a polyline. */
export function pointAlong(points: Point[], t: number): Point {
  const lengths = points.slice(1).map((point, at) => Math.hypot(point.x - points[at]!.x, point.y - points[at]!.y));
  let left = lengths.reduce((sum, length) => sum + length, 0) * Math.min(1, Math.max(0, t));
  for (let at = 0; at < lengths.length; at++) {
    const length = lengths[at]!;
    if (left <= length || at === lengths.length - 1) {
      const share = length ? left / length : 0;
      return { x: points[at]!.x + (points[at + 1]!.x - points[at]!.x) * share, y: points[at]!.y + (points[at + 1]!.y - points[at]!.y) * share };
    }
    left -= length;
  }
  return points[0]!;
}

/** The drawn path of one line along a track. */
export function trackPath(a: Station, b: Station, track: Pick<Track, 'route' | 'gx' | 'cy'>, offset = 0): string {
  return chamfered(trackPoints(a, b, track, offset));
}

/** Where each line sits on a shared track, centred on it. */
export function lineOffset(track: Pick<Track, 'lines'>, featureId: string): number {
  const at = track.lines.indexOf(featureId);
  return (at - (track.lines.length - 1) / 2) * LINE_GAP;
}

export function buildNetwork(bundle: Pick<RepoBundle, 'features'>, report?: Pick<QaReport, 'suites'>): Network {
  return layoutNetwork(networkLines(bundle, report));
}

/** A colour for every main flow, the same on every page. */
export function lineColors(bundle: Pick<RepoBundle, 'features'>): Map<string, { color: string; code: string }> {
  const flows = uniqueFlows(bundle.features.filter(isMain)).map((item) => item.feature);
  const letters = codes(flows);
  const colors = new Map<string, { color: string; code: string }>();
  flows.forEach((feature, index) => colors.set(feature.id, { color: LINE_COLORS[index % LINE_COLORS.length]!, code: letters[index]! }));
  // Repeats of a flow (the same button in several places) share its line.
  for (const feature of bundle.features) {
    if (colors.has(feature.id)) continue;
    const twin = flows.find((flow) => flow.title === feature.title && (flow.pageTitle ?? flow.page) === (feature.pageTitle ?? feature.page));
    if (twin) colors.set(feature.id, colors.get(twin.id)!);
  }
  return colors;
}

// ——— Lenses: what the map shows about each line ———

/** Who is looking: a visitor, anyone signed in, or someone with a role. */
export type Person = { kind: 'visitor' } | { kind: 'signed-in' } | { kind: 'role'; role: string };

/** Would this check stop that person? Unknown checks (database rules) stop no one we can prove. */
export function stops(gate: TripGate, person: Person): boolean {
  if (gate.unknown) return false;
  if (gate.kind === 'signed-in' || gate.kind === 'owner') return person.kind === 'visitor';
  if (gate.kind === 'role') {
    if (person.kind !== 'role') return true;
    // "Admin only?" names the role the check wants.
    const role = /^(.+) only\?$/.exec(gate.label)?.[1];
    return role !== undefined && role.toLowerCase() !== person.role.toLowerCase();
  }
  return false;
}

/** How far a person gets along a line: the trip item of the first check that turns them away, or undefined when nothing in the code stops them. */
export function reach(line: NetLine, person: Person): number | undefined {
  const at = line.trip.items.findIndex((item) => item.type === 'gate' && stops(item, person));
  return at < 0 ? undefined : at;
}

const RANK: Record<StepCoverage, number> = { untested: 0, passed: 1, warning: 2, failed: 3 };

/** A station's test result: the worst of its stops, over every line that passes. */
export function stationState(station: Station): StepCoverage {
  return station.stops.reduce<StepCoverage>((worst, entry) => (RANK[entry.stop.state] > RANK[worst] ? entry.stop.state : worst), 'untested');
}

/** The stations a "path:line" points at: the file's own stations, not the data it touches. */
export function stationsAt(network: Pick<Network, 'stations'>, where: string | undefined): Station[] {
  if (!where) return [];
  const path = where.replace(/:\d+(?::\d+)?$/, '');
  const own = network.stations.filter((station) => station.path === path && station.layer !== 'database');
  return own.length ? own : network.stations.filter((station) => station.path === path);
}

/** One part of the app as a line on the big-picture map. */
export interface PartRow {
  title: string;
  flows: number;
  /** How many stations the part has in each zone. */
  counts: Record<Layer, number>;
  y: number;
  /** Where its line starts and ends. */
  from: number;
  to: number;
}

/** A file several parts share: an interchange joining their lines. */
export interface Interchange {
  id: string;
  /** Its number in the key under the map. */
  n: number;
  label: string;
  path: string;
  layer: Layer;
  x: number;
  /** Its place among the zone's interchanges, left to right. */
  slot: number;
  /** The rows it joins, top to bottom, and the parts they are. */
  ys: number[];
  parts: string[];
}

export interface PartMap {
  rows: PartRow[];
  interchanges: Interchange[];
  zoneX: Record<Layer, number>;
  width: number;
  height: number;
}

export const PART_MAP = { left: 170, zone: 220, top: 64, row: 58, room: 130, perZone: 4, shared: 8 } as const;

/**
 * The whole app at a glance, however big: one line per part (not per flow) across the Screen,
 * Server and Database zones, a station per zone with how many files it stands for, and the files
 * several parts share drawn as interchanges joining their lines. Only real stations are counted.
 */
export function partMap(parts: readonly NetworkPart[]): PartMap {
  const { left, zone, top, row, room, perZone, shared: most } = PART_MAP;
  const zoneX = Object.fromEntries(ZONES.map((layer, index) => [layer, left + index * zone])) as Record<Layer, number>;
  const rows: PartRow[] = parts.map((part, index) => {
    const counts = Object.fromEntries(ZONES.map((layer) => [layer, part.stations.filter((station) => station.layer === layer).length])) as Record<Layer, number>;
    const used = ZONES.filter((layer) => counts[layer] > 0);
    const first = used[0] ?? 'screen';
    const last = used.at(-1) ?? first;
    return { title: part.title, flows: part.lines.length, counts, y: top + index * row, from: zoneX[first] - 26, to: zoneX[last] + room };
  });
  // Files more than one part goes through, most shared first, a few per zone so the map stays readable.
  const owners = new Map<string, { station: Station; rows: number[] }>();
  parts.forEach((part, index) => {
    for (const station of part.stations) {
      const entry = owners.get(station.id) ?? { station, rows: [] };
      entry.rows.push(index);
      owners.set(station.id, entry);
    }
  });
  const candidates = [...owners.values()].filter((entry) => entry.rows.length > 1 && ZONES.includes(entry.station.layer)).sort((a, b) => b.rows.length - a.rows.length || a.station.label.localeCompare(b.station.label));
  const perLayer = new Map<Layer, number>();
  const interchanges: Interchange[] = [];
  for (const { station, rows: at } of candidates) {
    const slot = perLayer.get(station.layer) ?? 0;
    if (slot >= perZone || interchanges.length >= most) continue;
    perLayer.set(station.layer, slot + 1);
    interchanges.push({
      id: station.id,
      n: interchanges.length + 1,
      label: station.label,
      path: station.path,
      layer: station.layer,
      x: zoneX[station.layer] + 40 + slot * 24,
      slot,
      ys: at.map((index) => rows[index]!.y),
      parts: at.map((index) => rows[index]!.title),
    });
  }
  return { rows, interchanges, zoneX, width: left + (ZONES.length - 1) * zone + room + 30, height: top + Math.max(0, rows.length - 1) * row + 40 };
}
