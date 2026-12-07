import type { Feature, RepoAnalysis } from '@codedna/shared';

/**
 * Test helper: scores an analysis against a hand-written golden expectation. Every fact is turned
 * into a short line ("db-write writes note (conventional)") keyed by the feature's entry kind and
 * source location, so precision and recall can be counted per category and a mismatch reads as
 * plain text.
 */

/** What the engine should find in one fixture. Feature keys are `entryKind path:line`. */
export interface GoldenExpectation {
  /** Feature key → the page it belongs to (`-` for none). */
  features: Record<string, string>;
  /** Feature key → `kind label (confidence)`, one line per effect. */
  effects: Record<string, string[]>;
  /** Feature key → `kind[:role] scope path:line (confidence)`. */
  gates: Record<string, string[]>;
  /** Feature key → `path:line` of every step CodeDNA says it can't follow. */
  unknowns: Record<string, string[]>;
  /** Finding kind → the feature keys it should be reported on. */
  findings: Record<string, string[]>;
  /** Feature key → its exact outline: depth-indented `stage: title (confidence)`. */
  flows: Record<string, string[]>;
}

export interface Finding {
  kind: string;
  featureId?: string;
}

export interface CategoryScore {
  expected: number;
  found: number;
  matched: number;
  precision: number;
  recall: number;
  /** Lines CodeDNA reported that the golden file doesn't have. */
  extra: string[];
  /** Lines the golden file has that CodeDNA missed. */
  missing: string[];
}

/** `entryKind path:line`, plus `#METHOD` for route handlers, which can share one export line. */
export const featureKey = (feature: Feature) => {
  const method = feature.entryKind === 'route-handler' ? /:(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \//.exec(feature.key)?.[1] : undefined;
  return `${feature.entryKind} ${feature.entry.path}:${feature.entry.highlightLine}${method ? `#${method}` : ''}`;
};
export const outline = (feature: Feature) => feature.steps.map((step) => `${'  '.repeat(step.depth)}${step.stage}: ${step.title} (${step.confidence})`);

/** Multiset comparison: two identical effects on one feature count twice. */
function score(expected: string[], found: string[]): CategoryScore {
  const left = new Map<string, number>();
  for (const line of expected) left.set(line, (left.get(line) ?? 0) + 1);
  const extra: string[] = [];
  let matched = 0;
  for (const line of found) {
    const count = left.get(line) ?? 0;
    if (count > 0) {
      left.set(line, count - 1);
      matched++;
    } else extra.push(line);
  }
  const missing = [...left].flatMap(([line, count]) => Array<string>(count).fill(line));
  return {
    expected: expected.length,
    found: found.length,
    matched,
    // Nothing found and nothing expected is a perfect score, not 0/0.
    precision: found.length ? matched / found.length : 1,
    recall: expected.length ? matched / expected.length : 1,
    extra: extra.sort(),
    missing: missing.sort(),
  };
}

const lines = (record: Record<string, string[]>) => Object.entries(record).flatMap(([key, items]) => items.map((item) => `${key} | ${item}`));

export interface GoldenScore {
  features: CategoryScore;
  effects: CategoryScore;
  gates: CategoryScore;
  unknowns: CategoryScore;
  findings: CategoryScore;
  /** Feature keys whose outline differs from the golden one. */
  flowMismatches: { key: string; expected: string[]; actual: string[] | undefined }[];
  flowsChecked: number;
}

export function scoreAnalysis(analysis: RepoAnalysis, findings: readonly Finding[], golden: GoldenExpectation, findingKinds: readonly string[]): GoldenScore {
  const byId = new Map(analysis.features.map((feature) => [feature.id, feature]));
  const actual = {
    features: analysis.features.map((feature) => `${featureKey(feature)} | ${feature.page ?? '-'}`),
    effects: analysis.features.flatMap((feature) => feature.effects.map((effect) => `${featureKey(feature)} | ${effect.kind} ${effect.label} (${effect.confidence})`)),
    gates: analysis.features.flatMap((feature) =>
      (feature.gates ?? []).map((gate) => `${featureKey(feature)} | ${gate.kind}${gate.role ? `:${gate.role}` : ''} ${gate.scope} ${gate.code.path}:${gate.code.highlightLine} (${gate.confidence})`),
    ),
    unknowns: analysis.features.flatMap((feature) => feature.steps.filter((step) => step.confidence === 'gap').map((step) => `${featureKey(feature)} | ${step.code.path}:${step.code.highlightLine}`)),
    findings: findings.flatMap((finding) => {
      const feature = finding.featureId ? byId.get(finding.featureId) : undefined;
      return findingKinds.includes(finding.kind) && feature ? [`${finding.kind} ${featureKey(feature)}`] : [];
    }),
  };
  const byKey = new Map(analysis.features.map((feature) => [featureKey(feature), feature]));
  const flowMismatches = Object.entries(golden.flows).flatMap(([key, expected]) => {
    const feature = byKey.get(key);
    const got = feature ? outline(feature) : undefined;
    return got && got.join('\n') === expected.join('\n') ? [] : [{ key, expected, actual: got }];
  });
  return {
    features: score(Object.entries(golden.features).map(([key, page]) => `${key} | ${page}`), actual.features),
    effects: score(lines(golden.effects), actual.effects),
    gates: score(lines(golden.gates), actual.gates),
    unknowns: score(lines(golden.unknowns), actual.unknowns),
    findings: score(Object.entries(golden.findings).flatMap(([kind, keys]) => keys.map((key) => `${kind} ${key}`)), actual.findings),
    flowMismatches,
    flowsChecked: Object.keys(golden.flows).length,
  };
}

/** One row per category: `effects   P 0.83  R 1.00  (5/6 found, 5/5 expected)`. */
export function formatScore(name: string, result: GoldenScore): string {
  const rows = (['features', 'effects', 'gates', 'unknowns', 'findings'] as const).map((category) => {
    const item = result[category];
    return `  ${category.padEnd(9)} P ${item.precision.toFixed(2)}  R ${item.recall.toFixed(2)}  (${item.matched}/${item.found} found, ${item.matched}/${item.expected} expected)`;
  });
  return [`${name}`, ...rows, `  flows     ${result.flowsChecked - result.flowMismatches.length}/${result.flowsChecked} exact`].join('\n');
}
