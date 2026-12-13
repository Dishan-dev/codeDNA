import type { Feature, LearningPath, RepoAnalysis } from '@codedna/shared';
import { DirectedGraph } from 'graphology';
import louvainModule from 'graphology-communities-louvain';
import pagerankModule from 'graphology-metrics/centrality/pagerank.js';
import { hash, humanize } from '../features/captions.js';
import { dependencyOrder } from '../graph/order.js';
import { seeded } from './util.js';

type PathInput = Pick<RepoAnalysis, 'files' | 'imports' | 'routes' | 'features'>;
type FileGraph = DirectedGraph<Record<string, never>, { weight: number }>;

// These CommonJS packages export a function directly. Their declarations describe an ES default.
const louvain = louvainModule as unknown as typeof louvainModule.default;
const pagerank = pagerankModule as unknown as typeof pagerankModule.default;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const SUPPORT_DIRECTORY = /(?:^|\/)(?:config|configs|types|typings|tests?|__tests__|e2e|cypress|mocks|__mocks__|fixtures|__fixtures__|generated|__generated__|gen|dist|build|out|\.next)(?:\/|$)/i;
const SUPPORT_FILE = /(?:^|\/)(?:(?:config|types?|tests?|specs?|global|env)\.[cm]?[jt]sx?|[^/]+\.(?:config|spec|test|d|generated|gen)\.[cm]?[jt]sx?|[^/]+\.json)$/i;
const STRUCTURE = new Set(['app', 'apps', 'api', 'src', 'pages', 'routes']);
const GENERAL_FOLDERS = new Set(['components', 'shared', 'lib', 'utils', 'ui']);
const FILE_CONVENTIONS = new Set(['index', 'page', 'layout', 'route', 'loading', 'error', 'actions']);
const TITLE_TEMPLATES = new Map([['lib', 'Shared code'], ['utils', 'Utilities'], ['ui', 'Interface'], ['signin', 'Sign in'], ['signup', 'Sign up'], ['auth', 'Sign-in and access']]);
const canStartHere = (file: string) => !SUPPORT_DIRECTORY.test(file) && !SUPPORT_FILE.test(file);

export function dependencyGraphOf({ files, imports, features }: PathInput): FileGraph {
  const graph: FileGraph = new DirectedGraph({ allowSelfLoops: false });
  for (const path of [...new Set(files.map((file) => file.path))].sort(compare)) graph.addNode(path);

  const edges = new Map<string, Map<string, number>>();
  const add = (from: string, to: string) => {
    if (from === to || !graph.hasNode(from) || !graph.hasNode(to)) return;
    const targets = edges.get(from) ?? new Map<string, number>();
    targets.set(to, (targets.get(to) ?? 0) + 1);
    edges.set(from, targets);
  };

  for (const edge of imports) if (edge.target) add(edge.from, edge.target);
  for (const feature of features) {
    let previous = feature.entry.path;
    for (const step of feature.steps) {
      const file = step.code.path;
      add(previous, file);
      previous = file;
    }
  }

  for (const from of [...edges.keys()].sort(compare)) {
    for (const [to, weight] of [...edges.get(from)!].sort(([a], [b]) => compare(a, b))) {
      graph.addDirectedEdge(from, to, { weight });
    }
  }
  return graph;
}

function dominant(values: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || compare(a, b))[0]?.[0];
}

function namedSegments(segments: readonly string[]): string[] {
  return segments.filter((segment) => segment && !/^[[(\s@.]/.test(segment) && !STRUCTURE.has(segment.toLowerCase()));
}

function labelsFor({ files, routes, features }: PathInput): Map<string, string> {
  const routed = new Map<string, string[]>();
  const add = (file: string, route: string) => {
    const segment = route === '/' ? 'home' : namedSegments(route.split('/'))[0];
    if (!segment) return;
    const labels = routed.get(file) ?? [];
    labels.push(segment);
    routed.set(file, labels);
  };
  for (const route of routes) add(route.file, route.route);
  for (const flow of features) if (flow.page?.startsWith('/')) add(flow.entry.path, flow.page);
  return new Map(files.map(({ path }) => {
    const folders = namedSegments(path.split('/').slice(0, -1));
    const folder = folders.find((segment) => !GENERAL_FOLDERS.has(segment.toLowerCase())) ?? folders[0];
    return [path, (dominant(routed.get(path) ?? []) ?? folder ?? 'app code').toLowerCase()];
  }));
}

function partTitles(groups: string[][], labels: ReadonlyMap<string, string>, byRank: (a: string, b: string) => number): string[] {
  const baseTitles = groups.map((files) => {
    const label = dominant(files.map((file) => labels.get(file)!)) ?? 'app code';
    return TITLE_TEMPLATES.get(label) ?? humanize(label);
  });
  const used = new Set(baseTitles);
  return baseTitles.map((title, index) => {
    if (baseTitles.indexOf(title) === baseTitles.lastIndexOf(title)) return title;
    // A shared folder can support several parts. Use a real file name to tell them apart.
    const files = [...groups[index]!].sort(byRank);
    for (const file of files) {
      const stem = file.split('/').at(-1)!.replace(/\.[^.]+$/, '');
      if (FILE_CONVENTIONS.has(stem)) continue;
      const name = title + ' · ' + humanize(stem);
      if (used.has(name)) continue;
      used.add(name);
      return name;
    }
    return title + ' · ' + files[0];
  });
}

function mergeParts(graph: FileGraph, groups: string[][], labels: ReadonlyMap<string, string>, maximum: number) {
  const groupOf = new Map(groups.flatMap((files) => files.map((file) => [file, files] as const)));
  while (groups.length > 1) {
    groups.sort((a, b) => a.length - b.length || compare(a[0]!, b[0]!));
    const source = groups[0]!;
    if (source.length >= 3 && groups.length <= maximum) break;
    groups.shift();

    // Prefer a group linked by real imports or flow steps. For disconnected files, use their folder.
    const strength = new Map<string[], number>();
    for (const file of source) {
      graph.forEachEdge(file, (_edge, { weight }, from, to) => {
        const other = groupOf.get(from === file ? to : from)!;
        if (other !== source) strength.set(other, (strength.get(other) ?? 0) + weight);
      });
    }
    const sourceLabel = labels.get(source[0]!);
    const similarity = (part: string[]) => Number(labels.get(part[0]!) === sourceLabel);
    groups.sort((a, b) => (strength.get(b) ?? 0) - (strength.get(a) ?? 0)
      || similarity(b) - similarity(a) || a.length - b.length || compare(a[0]!, b[0]!));
    const target = groups[0]!;
    target.push(...source);
    for (const file of source) groupOf.set(file, target);
  }
}

function learningGroups(graph: FileGraph, order: readonly string[], labels: ReadonlyMap<string, string>): string[][] {
  const maximum = Math.min(8, Math.max(1, Math.floor(order.length / 3)));
  const minimum = Math.min(3, maximum);
  const communities = louvain(graph, { rng: seeded('learning-path'), getEdgeWeight: 'weight' });
  const byCommunity = new Map<number, string[]>();
  for (const file of order) {
    const community = communities[file]!;
    const files = byCommunity.get(community) ?? [];
    files.push(file);
    byCommunity.set(community, files);
  }
  const groups = [...byCommunity.values()];
  mergeParts(graph, groups, labels, maximum);

  // Dense repos can have only one or two communities. Split in reading order while
  // keeping three files per part whenever the repo has enough files.
  while (groups.length < minimum) {
    groups.sort((a, b) => b.length - a.length || compare(a[0]!, b[0]!));
    const largest = groups[0]!;
    if (largest.length < 6) {
      const clustered = groups.flat();
      return Array.from({ length: minimum }, (_, index) =>
        clustered.slice(Math.floor(index * clustered.length / minimum), Math.floor((index + 1) * clustered.length / minimum)));
    }
    const inLargest = new Set(largest);
    const ordered = order.filter((file) => inLargest.has(file));
    const middle = Math.floor(ordered.length / 2);
    groups.splice(0, 1, ordered.slice(0, middle), ordered.slice(middle));
  }
  return groups;
}

function flowRank(feature: Feature, rank: Readonly<Record<string, number>>): number {
  const files = [...new Set([feature.entry.path, ...feature.steps.map((step) => step.code.path)])];
  return files.reduce((sum, file) => sum + (rank[file] ?? 0), 0) / files.length;
}

/** Build a reading path from resolved dependencies and file-to-file transitions in traced flows. */
export function buildLearningPath(analysis: PathInput, graph: FileGraph = dependencyGraphOf(analysis)): LearningPath {
  if (!graph.order) return { startHere: [], fileOrder: [], parts: [] };

  const rank = pagerank(graph, { getEdgeWeight: 'weight', maxIterations: 200 });
  const byRank = (left: string, right: string) => rank[right]! - rank[left]! || compare(left, right);
  const startHere = graph.nodes().filter(canStartHere).sort(byRank).slice(0, 5);
  const fileOrder = dependencyOrder(graph, byRank);
  const position = new Map(fileOrder.map((file, index) => [file, index]));
  const byPosition = (left: string, right: string) => position.get(left)! - position.get(right)!;
  const labels = labelsFor(analysis);
  const groups = learningGroups(graph, fileOrder, labels).map((group) => group.sort(byPosition)).sort((a, b) => byPosition(a[0]!, b[0]!));
  const titles = partTitles(groups, labels, byRank);
  const featuresByFile = new Map<string, { feature: Feature; rank: number }[]>();
  for (const feature of analysis.features) {
    const file = feature.entry.path;
    const flows = featuresByFile.get(file) ?? [];
    flows.push({ feature, rank: flowRank(feature, rank) });
    featuresByFile.set(file, flows);
  }

  const parts = groups.map((files, index) => ({
    id: 'part-' + hash([...files].sort(compare).join('\n')),
    title: titles[index]!,
    files,
    featureIds: files.flatMap((file) => featuresByFile.get(file) ?? [])
      .sort((a, b) => a.feature.difficulty - b.feature.difficulty || b.rank - a.rank || compare(a.feature.id, b.feature.id))
      .map(({ feature }) => feature.id),
  }));
  return { startHere, fileOrder, parts };
}
