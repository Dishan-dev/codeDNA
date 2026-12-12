import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exercised, featureRefs, observations, regressions, score } from './score.mjs';

const expected = { page: '/', flow: 'You press “Save note”', caseKind: 'empty' };
const key = JSON.stringify([expected.page, expected.flow, expected.caseKind]);
const trial = (status) => new Map([[key, { status }]]);

test('matches the traced flow and case even when the report title changes', () => {
  const analysis = { features: [{ id: 'save', page: '/', steps: [{ title: expected.flow }] }] };
  const checks = [
    { id: 'flow:save:empty', featureId: 'save', title: 'Different wording', caseKind: 'empty', status: 'failed' },
    { id: 'ai-only', featureId: 'save', caseKind: 'reach', source: 'ai', status: 'failed' },
  ];
  const report = { suites: [{ runner: 'flows', checks }, { runner: 'explore', checks: [{ id: 'ai:1', status: 'failed' }] }] };
  const seen = observations(report, featureRefs(analysis));
  assert.deepEqual(score([expected], [seen]).confirmed, [key]);
  assert.deepEqual([...seen.keys()], [key]);
});

test('counts misses, warnings, repeat changes and explicit flaky results', () => {
  assert.deepEqual(score([expected], [trial('failed'), trial('passed')]), {
    confirmed: [], missed: [key], falseAlarms: [], otherFailures: [], flaky: [key], warnings: [],
  });
  assert.deepEqual(score([expected], [trial('warning')]), {
    confirmed: [], missed: [key], falseAlarms: [], otherFailures: [], flaky: [], warnings: [key],
  });
  assert.deepEqual(score([], [trial('flaky')]).flaky, [key]);
  assert.deepEqual(score([], [trial('passed'), new Map()]).flaky, [key]);
  assert.deepEqual(score([expected], [new Map()]).missed, [key]);
});

test('counts false alarms on clean apps and keeps other failures for review', () => {
  const checks = trial('failed');
  checks.set('walk/walk:/:opens', { status: 'failed' });
  assert.deepEqual(score([], [checks, checks]).falseAlarms, [key, 'walk/walk:/:opens']);
  assert.deepEqual(score([expected], [checks]).falseAlarms, []);
  assert.deepEqual(score([expected], [checks]).otherFailures, ['walk/walk:/:opens']);
});

test('requires the right mode-specific case on a clean fixture', () => {
  const exercise = { ...expected, lookCaseKind: 'reach' };
  assert.equal(exercised(exercise, 'full', trial('passed')), true);
  assert.equal(exercised(exercise, 'full', trial('skipped')), false);
  assert.equal(exercised(exercise, 'look', trial('failed')), false);
  assert.equal(exercised(exercise, 'look', new Map([[JSON.stringify(['/', expected.flow, 'reach']), { status: 'passed' }]])), true);
});

test('the regression check compares each fixture and mode', () => {
  const normal = score([expected], [trial('failed')]);
  const missing = score([expected], [new Map()]);
  const noisy = score([], [trial('failed'), trial('passed')]);
  const clean = score([], [trial('passed')]);
  const baseline = { 'bug/full': normal, 'clean/look': clean };
  assert.deepEqual(regressions(baseline, baseline), []);
  assert.deepEqual(regressions(baseline, { 'bug/full': missing, 'clean/look': noisy }), [
    'bug/full lost a confirmed finding', 'bug/full missed more bugs',
    'clean/look has more false alarms', 'clean/look has more flaky checks',
  ]);
  assert.deepEqual(regressions(baseline, { 'bug/full': normal }), ['clean/look was not measured']);
});
