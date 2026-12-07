import type { Feature, Gate } from '@codedna/shared';
import { signInGates } from './flow-model';
import { isMain, uniqueFlows } from './flows';

/**
 * Who can do what: one row per flow, one column per kind of person (a visitor, anyone signed in,
 * and each role the code names), plus plain warnings where data changes with no check in front.
 * Built from the gates CodeDNA read; checks it can't see (database rules) are said, not guessed.
 */

export type Cell = 'yes' | 'own' | 'no';
export interface AccessRow {
  feature: Feature;
  cells: Cell[];
  /** The checks behind the row, for the "why" line. */
  gates: Gate[];
  /** True when it saves data, so the database may add rules CodeDNA can't see. */
  saves: boolean;
}
export interface AccessTable {
  columns: string[];
  rows: AccessRow[];
  warnings: { feature: Feature; text: string }[];
  /** False for bundles from before 2.1: only sign-in checks inside flows are known. */
  complete: boolean;
}

/** Gates for a flow: the engine's when present, else the sign-in checks found inside the flow. */
function gatesOf(feature: Feature): Gate[] {
  if (feature.gates) return feature.gates;
  return signInGates(feature).map((gate) => ({ kind: 'signed-in', scope: 'flow', code: gate.step.code, onFail: {}, confidence: 'conventional' }) satisfies Gate);
}

const unsure = (feature: Feature) => feature.partial || feature.steps.some((step) => step.confidence === 'gap');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function accessTable(features: readonly Feature[]): AccessTable {
  const flows = uniqueFlows(features.filter(isMain)).map((item) => item.feature);
  const roles = [...new Set(flows.flatMap((feature) => gatesOf(feature).flatMap((gate) => (gate.kind === 'role' && gate.role ? [gate.role] : []))))].sort();
  const columns = ['Visitor', 'Signed in', ...roles.map(capital)];
  const rows: AccessRow[] = flows.map((feature) => {
    const gates = gatesOf(feature).filter((gate) => gate.kind !== 'database');
    const signedIn = gates.some((gate) => gate.kind === 'signed-in' || gate.kind === 'owner' || gate.kind === 'role');
    const needed = new Set(gates.flatMap((gate) => (gate.kind === 'role' ? [gate.role ?? '?'] : [])));
    const owner = gates.some((gate) => gate.kind === 'owner');
    const allowed = (role?: string): Cell => {
      if (needed.size && !(role && needed.has(role))) return 'no';
      return owner ? 'own' : 'yes';
    };
    const cells: Cell[] = [signedIn ? 'no' : 'yes', allowed(undefined), ...roles.map((role) => allowed(role))];
    if (!needed.size && !owner) cells[1] = 'yes';
    const saves = feature.effects.some((effect) => effect.kind === 'db-write');
    return { feature, cells, gates, saves };
  });
  const warnings = rows
    .filter((row) => row.cells[0] === 'yes' && (row.saves || /\b(?:delete|remove|update|edit|change)\b/i.test(row.feature.title)))
    // Part of the flow unknown: a check may be hiding there, so the warning says "may", never "can".
    .map((row) => ({ feature: row.feature, text: `${unsure(row.feature) ? 'Anyone may be able to' : 'Anyone can'} ${lower(row.feature.title)}` }));
  return { columns, rows, warnings, complete: features.some((feature) => feature.gates !== undefined) };
}
