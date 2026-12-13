import { defaultChoices, visibleSteps, type StepCoverage } from '@codedna/learn-ui';
import { qaStatusOf, type Feature, type QaReport } from '@codedna/shared';

const RANK: Record<StepCoverage, number> = { untested: 0, passed: 1, warning: 2, failed: 3 };

/**
 * What the last QA run says about each step of a feature's story. A happy-path run that worked
 * lights its whole usual path green; a step a run broke at is red (worse results win). Steps no
 * run reached stay grey. Undefined when no flow of this feature was tested.
 */
export function storyCoverage(feature: Feature, report: Pick<QaReport, 'suites'> | undefined): Record<string, StepCoverage> | undefined {
  const checks = (report?.suites ?? []).filter((suite) => suite.runner === 'flows').flatMap((suite) => suite.checks).filter((check) => check.featureId === feature.id && check.status !== 'skipped');
  if (!checks.length) return undefined;
  const coverage: Record<string, StepCoverage> = {};
  const mark = (stepId: string, state: StepCoverage) => {
    if (RANK[state] > RANK[coverage[stepId] ?? 'untested']) coverage[stepId] = state;
  };
  const usual = visibleSteps(feature, defaultChoices(feature));
  for (const check of checks) {
    if (check.caseKind === 'happy-path' && check.status === 'passed') for (const step of usual) mark(step.id, 'passed');
    for (const step of check.steps ?? []) {
      if (!step.featureStepId || step.status === 'skipped') continue;
      const status = qaStatusOf({ ...step, ...(check.source ? { source: check.source } : {}) });
      mark(step.featureStepId, status === 'failed' ? 'failed' : status === 'warning' || status === 'flaky' ? 'warning' : 'passed');
    }
  }
  return coverage;
}
