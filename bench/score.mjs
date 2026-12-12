const keyOf = ({ page, flow, caseKind }) => JSON.stringify([page, flow, caseKind]);

export function featureRefs(analysis) {
  return new Map(analysis.features.map((feature) => [feature.id, { page: feature.page, flow: feature.steps[0]?.title }]));
}

/** Use the traced trigger caption, which is independent of the report's check title and wording. */
export function observations(report, features) {
  const checks = new Map();
  for (const suite of report.suites) {
    for (const check of suite.checks) {
      if (suite.runner === 'explore' || check.source === 'ai') continue;
      const feature = features.get(check.featureId);
      const key = suite.runner === 'flows' && feature && check.caseKind
        ? keyOf({ ...feature, caseKind: check.caseKind })
        : `${suite.runner}/${check.id}`;
      if (checks.has(key)) throw new Error(`Duplicate benchmark check ${key}`);
      checks.set(key, { status: check.status, detail: check.detail });
    }
  }
  return checks;
}

export function score(expected, trials) {
  const targets = expected.map(keyOf);
  const confirmed = targets.filter((key) => trials.every((trial) => trial.get(key)?.status === 'failed'));
  const falseAlarms = new Set();
  const otherFailures = new Set();
  const warnings = new Set();
  for (const trial of trials) {
    for (const [key, { status }] of trial) {
      if (status === 'failed' && !targets.includes(key)) (targets.length ? otherFailures : falseAlarms).add(key);
      if (status === 'warning') warnings.add(key);
    }
  }
  const allKeys = new Set(trials.flatMap((trial) => [...trial.keys()]));
  const flaky = [...allKeys].filter((key) => {
    const statuses = new Set(trials.map((trial) => trial.get(key)?.status));
    return statuses.has('flaky') || statuses.size > 1;
  });
  return { confirmed, missed: targets.filter((key) => !confirmed.includes(key)), falseAlarms: [...falseAlarms], otherFailures: [...otherFailures], flaky, warnings: [...warnings] };
}

/** Ensure controls on clean apps were exercised before interpreting zero false alarms. */
export function exercised(exercise, mode, trial) {
  if (!exercise) return true;
  const caseKind = mode === 'look' ? exercise.lookCaseKind : exercise.caseKind;
  const check = trial.get(keyOf({ ...exercise, caseKind }));
  return !!check && check.status !== 'skipped';
}

export function regressions(baseline, current) {
  const problems = [];
  for (const [name, before] of Object.entries(baseline)) {
    const after = current[name];
    if (!after) {
      problems.push(`${name} was not measured`);
      continue;
    }
    if (before.confirmed.some((key) => !after.confirmed.includes(key))) problems.push(`${name} lost a confirmed finding`);
    if (after.missed.length > before.missed.length) problems.push(`${name} missed more bugs`);
    if (after.falseAlarms.length > before.falseAlarms.length) problems.push(`${name} has more false alarms`);
    if (after.flaky.length > before.flaky.length) problems.push(`${name} has more flaky checks`);
  }
  return problems;
}
