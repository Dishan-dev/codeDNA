import type { Choices } from '@codedna/learn-ui';
import type { Feature, QaCheck, QaReport, QaStepResult, QaSuite } from '@codedna/shared';
import { holderOf } from './flow-explorer';
import { flowTrip, type FlowTrip } from './flow-model';

/**
 * One test run of one case, ready to replay on the flow map. Every frame is a step the browser
 * really took; a frame points at the code only when the run recorded which traced step it was,
 * so nothing is placed on the map by guesswork. Where the run went another way at a check (an
 * empty form refused, say), the map follows that way.
 */
export interface ReplayFrame {
  run: QaStepResult;
  /** The traced step this frame matched, when the run recorded one that is on the map. */
  stepId?: string;
  /** Its stop or gate on the trip. */
  item?: number;
}

export interface Replay {
  check: QaCheck;
  suite: QaSuite;
  feature: Feature;
  /** The trip coloured by this run alone, following the ways this run took. */
  trip: FlowTrip;
  choices: Choices;
  frames: ReplayFrame[];
  /** The frame that broke, if one did. */
  failedAt?: number;
}

/** Every flow case in a report that can be replayed: it belongs to a traced flow and has steps. */
export function replayableChecks(report: Pick<QaReport, 'suites'> | undefined): { check: QaCheck; suite: QaSuite }[] {
  return (report?.suites ?? []).flatMap((suite) => (suite.runner === 'flows' ? suite.checks.filter((check) => check.featureId && check.steps?.length).map((check) => ({ check, suite })) : []));
}

/** The ways this run took at each check: a recorded step that only runs one way decides it. */
export function choicesOf(feature: Feature, steps: readonly QaStepResult[]): Choices {
  const choices: Choices = {};
  for (const run of steps) {
    const step = run.featureStepId ? feature.steps.find((item) => item.id === run.featureStepId) : undefined;
    for (const when of step?.when ?? []) choices[when.branchId] = when.outcomeId;
  }
  return choices;
}

export function buildReplay(features: readonly Feature[], report: Pick<QaReport, 'suites'> | undefined, checkId: string): Replay | undefined {
  const found = replayableChecks(report).find((item) => item.check.id === checkId);
  const feature = found && features.find((item) => item.id === found.check.featureId);
  if (!found || !feature) return undefined;
  const { check, suite } = found;
  const choices = choicesOf(feature, check.steps!);
  // Only this case's results colour the trip, so it shows this run and not the others.
  const trip = flowTrip(feature, { suites: [{ ...suite, checks: [check] }] }, choices);
  const frames = check.steps!.map((run): ReplayFrame => {
    const item = run.featureStepId ? holderOf(trip.items, run.featureStepId) : -1;
    return item >= 0 ? { run, stepId: run.featureStepId!, item } : { run };
  });
  const failedAt = frames.findIndex((frame) => frame.run.status === 'failed' || frame.run.status === 'flaky');
  return { check, suite, feature, trip, choices, frames, ...(failedAt >= 0 ? { failedAt } : {}) };
}

/** How far along the map the run has got by a frame: the furthest stop it has reached so far. */
export function reachedBy(replay: Pick<Replay, 'frames'>, frame: number): number {
  let reached = -1;
  for (const [at, item] of replay.frames.entries()) {
    if (at > frame) break;
    if (item.item !== undefined && item.run.status !== 'skipped') reached = Math.max(reached, item.item);
  }
  return reached;
}
