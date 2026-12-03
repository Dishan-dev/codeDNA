import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QaCheck, QaReport, RepoBundle } from '@codedna/shared';
import { brokenReports, brokenSentence, fixPrompt } from './broken';

const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const order = bundle.features.find((item) => item.title === 'Place order')!;
const save = order.steps.find((step) => step.title === 'Saves a new order')!;
const steps: QaCheck['steps'] = [
  { kind: 'open', label: 'Open /checkout', status: 'passed' },
  { kind: 'fill', label: 'Fill in 2 of 2 fields', status: 'passed' },
  { kind: 'press', label: 'Press “Place order”', status: 'passed' },
  { kind: 'server', label: 'Server answers', status: 'failed', detail: 'Answered 500.', http: { method: 'POST', url: 'http://localhost:3000/checkout', status: 500 }, featureStepId: save.id },
  { kind: 'result', label: 'What happens next', status: 'skipped' },
];
const crash: QaCheck = { id: `flow:${order.id}:happy-path`, title: 'Place order — Filled in properly', status: 'failed', caseKind: 'happy-path', featureId: order.id, inputs: { productId: 'pro_42', quantity: '2' }, steps, evidence: ['500 POST http://localhost:3000/checkout'], screenshot: 'run-1/place-order.jpg' };
const empty: QaCheck = { id: `flow:${order.id}:empty`, title: 'Place order — Sent empty', status: 'failed', caseKind: 'empty', featureId: order.id, detail: 'It accepted empty data.', steps: [{ kind: 'press', label: 'Press “Place order”', status: 'passed' }, { kind: 'result', label: 'What happens next', status: 'failed' }] };
const report = { suites: [{ runner: 'flows', checks: [empty, crash, { ...crash, id: 'ok', status: 'passed' }] }] } as unknown as QaReport;

describe('broken reports', () => {
  it('says what broke in plain words, crashes first', () => {
    const reports = brokenReports(report, bundle.features);
    expect(reports.map((item) => item.sentence)).toEqual(['When you press “Place order”, the server crashes (it answered 500).', '“Place order” accepts an empty form, but the code says it should refuse it.']);
  });

  it('names what the tester did, the request, the stop and line, and the screenshot', () => {
    const [first] = brokenReports(report, bundle.features);
    expect(first).toMatchObject({ caseTitle: expect.any(String), http: 'POST /checkout → 500', stepId: save.id, code: { path: 'app/actions/orders.ts', highlightLine: save.code.highlightLine }, screenshot: 'run-1/place-order.jpg' });
    expect(first!.did).toEqual(['Open /checkout', 'Fill in 2 of 2 fields (productId: “pro_42”, quantity: “2”)', 'Press “Place order”', 'Server answers']);
  });

  it('builds a fix prompt with the flow, the steps, the error, the status and the code', () => {
    const prompt = fixPrompt(brokenReports(report, bundle.features)[0]!);
    expect(prompt).toContain('The “Place order” flow in my Next.js app is broken.');
    expect(prompt).toContain('1. Open /checkout');
    expect(prompt).toContain('HTTP: POST /checkout → 500');
    expect(prompt).toContain('500 POST http://localhost:3000/checkout');
    expect(prompt).toContain(`Where: app/actions/orders.ts, line ${save.code.highlightLine}`);
    expect(prompt.trim().endsWith('Explain the cause and suggest a fix.')).toBe(true);
  });

  it('names the fields the test sent, and adds an AI guess to the prompt only as a marked guess', () => {
    const withSent = { suites: [{ runner: 'flows', checks: [{ ...crash, steps: steps!.map((step) => (step.kind === 'server' ? { ...step, http: { ...step.http!, sent: ['productId', 'quantity'] } } : step)) }] }] } as unknown as QaReport;
    const item = brokenReports(withSent, bundle.features)[0]!;
    expect(item.http).toBe('POST /checkout → 500 (sent: productId, quantity)');
    expect(fixPrompt(item)).not.toContain('first guess');
    const guessed = fixPrompt(item, 'Next.js', 'The userId has no matching user.\nFix: check the session first.');
    expect(guessed).toContain('A first guess at the cause (AI, from the facts above): The userId has no matching user. Fix: check the session first.');
    expect(guessed.trim().endsWith('Explain the cause and suggest a fix.')).toBe(true);
  });

  it('adds the likely cause from the common patterns, and puts it in the fix prompt', () => {
    const [first, second] = brokenReports(report, bundle.features);
    expect(first!.known?.rule).toBe('status-server-error');
    expect(second!.known?.rule).toBe('case-empty');
    const prompt = fixPrompt(second!);
    expect(prompt).toContain('Likely cause (a common pattern CodeDNA recognised): Nothing checks the form on the server');
    expect(prompt).toContain('Usual fix: ');
  });

  it('has a sentence for each kind of failure', () => {
    const base = { id: 'x', title: 'x', status: 'failed' as const, featureId: order.id };
    expect(brokenSentence({ ...base, caseKind: 'double-submit', steps: [{ kind: 'press', label: 'Press “Place order”', status: 'passed' }] }, order)).toBe('Pressing “Place order” twice does it twice.');
    expect(brokenSentence({ ...base, caseKind: 'signed-out' }, order)).toBe('Someone who isn’t signed in can use “Place order”.');
    expect(brokenSentence(base, order, { kind: 'find', label: 'Find “Place order”', status: 'failed' })).toBe('The tester couldn’t find “Place order” on the page.');
    expect(brokenSentence(base, order, { kind: 'server', label: 'Server answers', status: 'failed', http: { method: 'POST', url: '/x', error: 'net::ERR_CONNECTION_REFUSED' } })).toBe('When you press “Place order”, the server doesn’t answer.');
  });
});
