import { conditionText, defaultChoices, type Choices } from '@codedna/learn-ui';
import type { Branch, Feature, Step } from '@codedna/shared';
import type { FlowTrip, Layer, LinkData, TripItem } from './flow-model';

/**
 * The flow explorer's map: the trip laid out in three lanes (Screen, Server, Database), one column
 * per stop or gate, in the order CodeDNA traced them. Edges join only items that follow each other
 * on the traced path; nothing is added to make the picture tidier. Pure, so it is unit-tested.
 */

export type Detail = 'overview' | 'detail';
export const LANES: Layer[] = ['screen', 'server', 'database'];

const SIZE: Record<Detail, { stop: { w: number; h: number }; gate: { w: number; h: number }; lane: number }> = {
  overview: { stop: { w: 184, h: 68 }, gate: { w: 156, h: 68 }, lane: 166 },
  detail: { stop: { w: 224, h: 100 }, gate: { w: 184, h: 100 }, lane: 206 },
};
/** Room between columns, where the arrow and the data on it sit. */
export const GAP = 136;
const LEFT = 40;
const TOP_PAD = 36;
const EMPTY_LANE = 44;
const END = { w: 168, h: 52 };

export interface MapNode {
  index: number;
  item: TripItem;
  lane: Layer;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapEdge {
  /** Index of the item it leaves (the label/data key in the trip). */
  from: number;
  to: number;
  /** SVG path in map coordinates. */
  d: string;
  /** Where the label sits: the middle of the arrow. */
  mid: { x: number; y: number };
  label?: string;
  data?: LinkData;
}

export interface MapLane {
  layer: Layer;
  top: number;
  height: number;
  /** No traced step runs here in this flow. */
  empty: boolean;
}

export interface FlowMap {
  nodes: MapNode[];
  edges: MapEdge[];
  lanes: MapLane[];
  /** A dashed stop after the last item when a limit stopped CodeDNA before the end. */
  end?: { x: number; y: number; w: number; h: number; d: string };
  width: number;
  height: number;
}

/** The lane an item sits in. Gates sit where the check runs: the database's rules in the database, others on the server side or where the trip already is. */
export function laneOf(items: readonly TripItem[], index: number): Layer {
  const item = items[index]!;
  if (item.type === 'stop') return item.layer;
  if (item.unknown) return 'database';
  for (let at = index - 1; at >= 0; at--) {
    const before = items[at]!;
    if (before.type === 'stop') return before.layer === 'database' ? 'server' : before.layer;
  }
  return 'server';
}

const edgePath = (x1: number, y1: number, x2: number, y2: number) => {
  if (Math.abs(y1 - y2) < 1) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const mx = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
};

export function layoutFlow(trip: FlowTrip, detail: Detail, partial = false): FlowMap {
  const size = SIZE[detail];
  const lanesUsed = new Set(trip.items.map((_, index) => laneOf(trip.items, index)));
  let top = 0;
  const lanes: MapLane[] = LANES.map((layer) => {
    const empty = !lanesUsed.has(layer);
    const lane = { layer, top, height: empty ? EMPTY_LANE : size.lane, empty };
    top += lane.height;
    return lane;
  });
  const laneTop = (layer: Layer) => lanes.find((lane) => lane.layer === layer)!.top;

  let x = LEFT;
  const nodes: MapNode[] = trip.items.map((item, index) => {
    const box = item.type === 'gate' ? size.gate : size.stop;
    const lane = laneOf(trip.items, index);
    const node = { index, item, lane, x, y: laneTop(lane) + TOP_PAD, w: box.w, h: box.h };
    x += box.w + GAP;
    return node;
  });

  const edges: MapEdge[] = [];
  for (let index = 0; index < nodes.length - 1; index++) {
    const a = nodes[index]!;
    const b = nodes[index + 1]!;
    const [x1, y1, x2, y2] = [a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2];
    const label = trip.links.get(index);
    const data = trip.data.get(index);
    edges.push({ from: index, to: index + 1, d: edgePath(x1, y1, x2, y2), mid: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }, ...(label ? { label } : {}), ...(data ? { data } : {}) });
  }

  let end: FlowMap['end'];
  const last = nodes[nodes.length - 1];
  if (partial && last) {
    const ex = last.x + last.w + GAP;
    const ey = last.y + (last.h - END.h) / 2;
    end = { x: ex, y: ey, ...END, d: edgePath(last.x + last.w, last.y + last.h / 2, ex, ey + END.h / 2) };
    x = ex + END.w + GAP;
  }
  return { nodes, edges, lanes, ...(end ? { end } : {}), width: x - GAP + LEFT, height: top };
}

/** One way a branch in the code can go, and whether the map is showing it now. */
export interface ForkWay {
  outcomeId: string;
  /** The code's own answer, e.g. "Yes" or "No". */
  label: string;
  chosen: boolean;
  /** The way the map takes when nobody has picked one: the one most of the code follows. */
  usual: boolean;
  /** The first step that way, when the code shows one. */
  next?: Pick<Step, 'id' | 'title'>;
}

export interface Fork {
  branch: Branch;
  /** The check in the code, e.g. "!token". */
  condition: string;
  ways: ForkWay[];
}

/**
 * The branches that start at each item of the trip: for stops, the checks among their steps; for
 * gates, the check the gate stands for. Only branches with two or more ways in the code.
 */
export function forksOf(feature: Feature, trip: FlowTrip, choices: Choices): Map<number, Fork[]> {
  const defaults = defaultChoices(feature);
  const forks = new Map<number, Fork[]>();
  trip.items.forEach((item, index) => {
    const ids = new Set(item.type === 'gate' ? [item.step.id] : item.steps.map((step) => step.id));
    const here = feature.branches
      .filter((branch) => ids.has(branch.stepId) && branch.outcomes.length > 1)
      .map((branch) => ({
        branch,
        condition: conditionText(branch),
        ways: branch.outcomes.map((outcome) => {
          const next = feature.steps.find((step) => step.id === outcome.nextStepId);
          return { outcomeId: outcome.id, label: outcome.label, chosen: (choices[branch.id] ?? defaults[branch.id]) === outcome.id, usual: defaults[branch.id] === outcome.id, ...(next ? { next: { id: next.id, title: next.title } } : {}) };
        }),
      }));
    if (here.length) forks.set(index, here);
  });
  return forks;
}

/** The item that holds a step (a stop with the step, or the gate on it). */
export function holderOf(items: readonly TripItem[], stepId: string | undefined): number {
  if (!stepId) return -1;
  return items.findIndex((item) => (item.type === 'gate' ? item.step.id === stepId : item.steps.some((step) => step.id === stepId)));
}

/** The view that fits the whole map in a box, never larger than life. */
export function fitView(map: Pick<FlowMap, 'width' | 'height'>, box: { width: number; height: number }, min = 0.3) {
  const k = Math.max(min, Math.min(1, (box.width - 32) / map.width, (box.height - 32) / map.height));
  return { k, x: (box.width - map.width * k) / 2, y: Math.max(8, (box.height - map.height * k) / 2) };
}

/** The view that brings a box into sight with a margin, moving as little as possible. */
export function revealView(view: { x: number; y: number; k: number }, target: { x: number; y: number; w: number; h: number }, box: { width: number; height: number }, margin = 72) {
  const left = target.x * view.k + view.x;
  const right = (target.x + target.w) * view.k + view.x;
  const top = target.y * view.k + view.y;
  const bottom = (target.y + target.h) * view.k + view.y;
  let { x, y } = view;
  if (left < margin || right > box.width - margin) x = box.width / 2 - (target.x + target.w / 2) * view.k;
  if (top < 8 || bottom > box.height - 8) y = box.height / 2 - (target.y + target.h / 2) * view.k;
  return { ...view, x, y };
}
