import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AI_MODEL, aiPromptFor, type RepoBundle } from '@codedna/shared';
import { aiStatusOf, createAiHelper, createExploreDecider, replyText } from './ai.js';
import { vetDecision, type ExploreSnapshot } from './qa/explore-runner.js';

const bundle = JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'web', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const order = bundle.features.find((feature) => feature.title === 'Place order')!;

/** Records requests and answers like the API would, so nothing leaves the machine in tests. */
function fakeClient(reply: { text?: string; stop_reason?: string }) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return { content: reply.text === undefined ? [] : [{ type: 'text', text: reply.text }], stop_reason: reply.stop_reason ?? 'end_turn' };
        },
      },
    },
  };
  return { client: client as never, requests };
}

describe('the AI helper', () => {
  it('is off without a key, and can be turned off', () => {
    expect(aiStatusOf({}).enabled).toBe(false);
    expect(aiStatusOf({}).reason).toContain('ANTHROPIC_API_KEY');
    expect(aiStatusOf({ ANTHROPIC_API_KEY: 'k', CODEDNA_AI: 'off' }).enabled).toBe(false);
    expect(aiStatusOf({ ANTHROPIC_API_KEY: 'k' })).toEqual({ enabled: true, model: AI_MODEL });
  });

  it('sends exactly the prompt the consent dialog shows', async () => {
    const { client, requests } = fakeClient({ text: 'It checks you are signed in, like a doorman.' });
    const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client);
    const step = order.steps.find((item) => item.concepts.includes('authentication'))!;
    const answer = await helper.ask({ kind: 'explain-step', featureId: order.id, stepId: step.id });
    expect(answer).toEqual({ text: 'It checks you are signed in, like a doorman.' });
    const shown = aiPromptFor(bundle, { kind: 'explain-step', featureId: order.id, stepId: step.id });
    expect('problem' in shown).toBe(false);
    expect(requests[0]).toMatchObject({ model: AI_MODEL, system: (shown as { system: string }).system, messages: [{ role: 'user', content: (shown as { user: string }).user }], fallbacks: 'default' });
  });

  it('refuses asks it can’t build, and says when the model declined', async () => {
    const { client, requests } = fakeClient({ stop_reason: 'refusal' });
    const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client);
    expect(await helper.ask({ kind: 'ask-line', path: 'nope.ts', line: 1 })).toEqual({ problem: 'CodeDNA doesn’t show that line, so it can’t be asked about.' });
    expect(await helper.ask({ kind: 'explain-back', featureId: order.id, text: '' })).toEqual({ problem: 'Write your explanation first.' });
    expect(requests).toHaveLength(0);
    expect(await helper.ask({ kind: 'explain-back', featureId: order.id, text: 'It saves the order.' })).toEqual({ problem: 'The AI helper declined to answer this one.' });
    expect(await createAiHelper(bundle, {}, client).ask({ kind: 'explain-back', featureId: order.id, text: 'x' })).toMatchObject({ problem: expect.stringContaining('ANTHROPIC_API_KEY') });
  });

  it('marks an answer cut short', () => {
    expect(replyText({ content: [{ type: 'text', text: 'Half' }] as never, stop_reason: 'max_tokens' })).toEqual({ text: 'Half…' });
  });
});

describe('the AI explorer', () => {
  const snapshot: ExploreSnapshot = {
    path: '/checkout',
    title: 'Shop',
    text: 'Checkout',
    elements: [
      { id: 0, tag: 'input', role: 'input', type: 'text', name: 'Coupon code' },
      { id: 1, tag: 'button', role: 'button', name: 'Place order' },
      { id: 2, tag: 'button', role: 'button', name: 'Delete account' },
    ],
    problems: [],
  };

  it('reads Claude’s structured decision', async () => {
    const { client, requests } = fakeClient({ text: JSON.stringify({ action: 'fill', element: 0, value: '😀😀😀', reason: 'Try emoji in the coupon.' }) });
    const decider = createExploreDecider({ ANTHROPIC_API_KEY: 'k' }, client);
    expect('problem' in decider).toBe(false);
    const decision = await (decider as Exclude<typeof decider, { problem: string }>).decide(snapshot, []);
    expect(decision).toEqual({ action: 'fill', element: 0, value: '😀😀😀', reason: 'Try emoji in the coupon.' });
    expect(JSON.stringify(requests[0])).not.toContain('placeOrder');
    expect(requests[0]).toMatchObject({ output_config: { format: { type: 'json_schema' } } });
  });

  it('never presses destructive controls or things that aren’t there', () => {
    expect(vetDecision({ action: 'click', element: 1, value: '', reason: '' }, snapshot)).toMatchObject({ name: 'Place order' });
    expect(vetDecision({ action: 'click', element: 2, value: '', reason: '' }, snapshot)).toContain('can’t be undone');
    expect(vetDecision({ action: 'click', element: 9, value: '', reason: '' }, snapshot)).toContain('isn’t on the page');
    expect(vetDecision({ action: 'fill', element: 1, value: 'x', reason: '' }, snapshot)).toContain('isn’t a field');
  });
});

describe('AI wording (explain)', () => {
  const place = () => {
    const dir = mkdtempSync(join(tmpdir(), 'codedna-explain-'));
    return { dir, cachePath: join(dir, '.codedna', 'ai-cache.json'), reportPath: join(dir, '.codedna', 'qa-report.json') };
  };

  it('rewords a file card from engine facts, then answers from the cache', async () => {
    const { client, requests } = fakeClient({ text: 'It takes the order form, checks you are signed in and saves the order.' });
    const where = place();
    try {
      const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client, where);
      const first = await helper.explain({ kind: 'file-summary', path: 'app/actions/orders.ts' });
      const again = await helper.explain({ kind: 'file-summary', path: 'app/actions/orders.ts' });
      expect(first).toMatchObject({ source: 'ai', facts: { file: 'app/actions/orders.ts', usedInFlows: ['Place order'] } });
      expect(again).toMatchObject({ source: 'cache' });
      expect(requests).toHaveLength(1);
      expect(String((requests[0]!.messages as { content: string }[])[0]!.content)).not.toContain('export async function');
    } finally {
      rmSync(where.dir, { recursive: true, force: true });
    }
  });

  it('explains why a tested flow broke, from the saved report', async () => {
    const { client, requests } = fakeClient({ text: 'The order is saved with a userId that has no matching user.\nFix: check the session before saving.' });
    const where = place();
    try {
      const save = order.steps.find((step) => step.stage === 'database' && step.code.path === 'app/actions/orders.ts')!;
      mkdirSync(join(where.dir, '.codedna'), { recursive: true });
      writeFileSync(where.reportPath, JSON.stringify({ version: 1, repoId: bundle.id, repoName: 'Snackshop', createdAt: '2026-12-02T00:00:00Z', tool: { name: 'codedna', version: '0' }, suites: [{ runner: 'flows', title: 'Flows', status: 'failed', startedAt: '', durationMs: 0, checks: [{ id: 'c1', title: 'Place order', status: 'failed', featureId: order.id, caseKind: 'happy-path', evidence: ['500 POST http://localhost:3000/checkout'], steps: [{ kind: 'server', label: 'Server answers', status: 'failed', detail: 'Answered 500.', http: { method: 'POST', url: 'http://localhost:3000/checkout', status: 500, sent: ['productId', 'quantity'] }, featureStepId: save.id }] }] }] }));
      const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client, where);
      const answer = await helper.explain({ kind: 'broken-cause', checkId: 'c1' });
      expect(answer).toMatchObject({ source: 'ai', facts: { status: 500, fieldsSent: ['productId', 'quantity'], file: 'app/actions/orders.ts' } });
      expect(String((requests[0]!.messages as { content: string }[])[0]!.content)).toContain('"status": 500');
      expect(await helper.explain({ kind: 'broken-cause', checkId: 'nope' })).toEqual({ problem: 'CodeDNA has no facts for that here.' });
    } finally {
      rmSync(where.dir, { recursive: true, force: true });
    }
  });

  it('shows the template when AI is off, and says why', async () => {
    const helper = createAiHelper(bundle, {}, undefined, place());
    expect(await helper.explain({ kind: 'file-summary', path: 'app/actions/orders.ts' })).toMatchObject({ source: 'template', reason: expect.stringContaining('ANTHROPIC_API_KEY') });
    expect(helper.status().wording).toMatchObject({ enabled: false });
    expect(createAiHelper(bundle, { CODEDNA_AI_PROVIDER: 'ollama' }).status().wording).toEqual({ enabled: true, provider: 'Ollama on this computer (llama3.2)' });
  });
});
