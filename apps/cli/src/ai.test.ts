import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetExplainCache } from '@codedna/node';
import { AI_MODEL, aiPromptFor, flowOverview, learningWordingFacts, type RepoBundle } from '@codedna/shared';
import { aiStatusOf, createAiHelper, createExploreDecider, replyText } from './ai.js';
import { vetDecision, type ExploreSnapshot } from './qa/explore-runner.js';

const bundle = JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'web', 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const order = bundle.features.find((feature) => feature.title === 'Place order')!;
const reworded = (text: string) => JSON.stringify({ results: [{ id: 'p1', text }] });

beforeEach(() => resetExplainCache());

function requestPacket(message: string): unknown {
  return (JSON.parse(message.slice(message.indexOf('['), message.indexOf('\n\nFor each packet'))) as unknown[])[0];
}

/** Records requests and answers like the API would, so nothing leaves the machine in tests. */
function fakeClient(reply: { text?: string; stop_reason?: string; usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number } }) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return { content: reply.text === undefined ? [] : [{ type: 'text', text: reply.text }], stop_reason: reply.stop_reason ?? 'end_turn', usage: reply.usage };
        },
      },
    },
  };
  return { client: client as never, requests };
}

/** Answers like Gemini's generateContent would, and records the request bodies. */
function fakeGemini(reply: { text?: string; finishReason?: string; status?: number; usage?: { promptTokenCount: number; candidatesTokenCount: number } }) {
  const requests: Record<string, unknown>[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: reply.text === undefined ? [] : [{ text: reply.text }] }, finishReason: reply.finishReason ?? 'STOP' }], usageMetadata: reply.usage }), { status: reply.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

describe('the AI helper', () => {
  it('only sends traced labels for a flow name and rejects an ungrounded name', async () => {
    const { fetch, requests } = fakeGemini({ text: JSON.stringify({ results: [{ id: 'p1', text: 'Open /made-up.' }] }) });
    const helper = createAiHelper(bundle, { GEMINI_API_KEY: 'g' }, undefined, undefined, fetch);
    expect(await helper.explain({ kind: 'flow-title', featureId: order.id })).toMatchObject({ source: 'template', text: 'Place order' });
    const packet = JSON.stringify(requests[0]);
    expect(packet).toContain('Place order');
    expect(packet).not.toContain('excerpt');
    expect(packet).not.toContain('!session');
  });

  it('rewords learning facts through Gemini and reuses the validated part wording', async () => {
    const part = bundle.learningPath!.parts.find((item) => item.featureIds.includes(order.id))!;
    const response = 'Orders and checkout\nThis part covers checkout. Follow its lessons to see how it works.';
    const { fetch, requests } = fakeGemini({ text: JSON.stringify({ results: [{ id: 'p1', text: response }] }) });
    const helper = createAiHelper(bundle, { GEMINI_API_KEY: 'g' }, undefined, undefined, fetch);
    const ask = { kind: 'part-wording', partId: part.id } as const;
    expect(await helper.explain(ask)).toMatchObject({ source: 'ai', text: response });
    expect(await helper.explain(ask)).toMatchObject({ source: 'cache', text: response });
    expect(requests).toHaveLength(1);
  });

  it('builds step and hint packets without source, and falls back for an invented field', async () => {
    const step = order.steps.find((item) => item.title === 'Checks !session')!;
    const ask = { kind: 'step-wording', featureId: order.id, stepId: step.id } as const;
    const question = Object.values(bundle.plan.lessons).find((item) => item.featureId === order.id)!;
    const prediction = question.predictions![0]!;
    expect(learningWordingFacts(bundle, { kind: 'prediction-hint', lessonId: question.id, predictionId: prediction.id })?.facts).toEqual({ hint: prediction.hint });
    const { fetch, requests } = fakeGemini({ text: JSON.stringify({ results: [{ id: 'p1', text: 'It checks the field "madeup".' }] }) });
    const helper = createAiHelper(bundle, { GEMINI_API_KEY: 'g' }, undefined, undefined, fetch);
    expect(await helper.explain({ ...ask, stepId: 'missing' })).toHaveProperty('problem');
    expect(await helper.explain(ask)).toMatchObject({ source: 'template', text: step.plain });
    const body = JSON.stringify(requests[0]);
    expect(body).toContain('!session');
    expect(body).not.toContain('excerpt');
    expect(body).not.toContain('Asks a yes/no question');
  });

  it('is off without a key, and can be turned off', () => {
    expect(aiStatusOf({}).enabled).toBe(false);
    expect(aiStatusOf({}).reason).toContain('ANTHROPIC_API_KEY');
    expect(aiStatusOf({ ANTHROPIC_API_KEY: 'k', CODEDNA_AI: 'off' }).enabled).toBe(false);
    expect(aiStatusOf({ ANTHROPIC_API_KEY: 'k' })).toEqual({ enabled: true, model: AI_MODEL, provider: 'Anthropic' });
    expect(aiStatusOf({ GEMINI_API_KEY: 'g' })).toEqual({ enabled: true, model: 'gemini-3.6-flash', provider: 'Google Gemini' });
    expect(aiStatusOf({ GEMINI_API_KEY: 'g', CODEDNA_AI: 'off' }).enabled).toBe(false);
  });

  it('uses Gemini’s checked response and caches it with its traced source', async () => {
    const { fetch, requests } = fakeGemini({ text: reworded('It checks you are signed in.') });
    const helper = createAiHelper(bundle, { GEMINI_API_KEY: 'g' }, undefined, undefined, fetch);
    const step = order.steps.find((item) => item.concepts.includes('authentication'))!;
    const ask = { kind: 'explain-step', featureId: order.id, stepId: step.id } as const;
    expect(await helper.ask(ask)).toEqual({ text: 'It checks you are signed in.', source: 'ai', reference: { file: step.code.path, line: step.code.highlightLine } });
    expect(await helper.ask(ask)).toMatchObject({ source: 'cache' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ generationConfig: { responseMimeType: 'application/json' } });
    resetExplainCache();
    expect(await createAiHelper(bundle, { GEMINI_API_KEY: 'g' }, undefined, undefined, fakeGemini({ status: 400 }).fetch).ask(ask)).toMatchObject({ source: 'template', text: step.plain, reason: expect.stringContaining('Gemini') });
  });

  it('sends the same traced facts and instructions shown before consent', async () => {
    const { client, requests } = fakeClient({ text: reworded('It checks you are signed in, like a doorman.') });
    const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client);
    const step = order.steps.find((item) => item.concepts.includes('authentication'))!;
    const answer = await helper.ask({ kind: 'explain-step', featureId: order.id, stepId: step.id });
    expect(answer).toMatchObject({ text: 'It checks you are signed in, like a doorman.', source: 'ai' });
    const shown = aiPromptFor(bundle, { kind: 'explain-step', featureId: order.id, stepId: step.id });
    if ('problem' in shown) throw new Error(shown.problem);
    expect(requests[0]).toMatchObject({ model: AI_MODEL, system: shown.system, fallbacks: 'default' });
    const message = (requests[0]!.messages as { content: string }[])[0]!.content;
    expect(requestPacket(message)).toMatchObject({ facts: shown.packet.facts });
    expect(message).not.toContain('excerpt');
  });

  it('refuses asks it can’t build, and says when the model declined', async () => {
    const { client, requests } = fakeClient({ stop_reason: 'refusal' });
    const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client);
    expect(await helper.ask({ kind: 'ask-line', path: 'nope.ts', line: 1 })).toEqual({ problem: 'CodeDNA doesn’t show that line, so it can’t be asked about.' });
    expect(await helper.ask({ kind: 'explain-back', featureId: order.id, text: '' })).toEqual({ problem: 'Write your explanation first.' });
    expect(requests).toHaveLength(0);
    expect(await helper.ask({ kind: 'explain-back', featureId: order.id, text: 'It saves the order.' })).toMatchObject({ source: 'template', reason: 'The AI declined to answer this one.' });
    expect(await createAiHelper(bundle, {}, client).ask({ kind: 'explain-back', featureId: order.id, text: 'x' })).toMatchObject({ source: 'template', reason: expect.stringContaining('ANTHROPIC_API_KEY') });
  });

  it('checks tutor feedback against the trace and keeps learner claims out of its evidence', async () => {
    const env = { GEMINI_API_KEY: 'g' };
    const credential = `github_pat_${'example_'.repeat(8)}`;
    const ask = { kind: 'explain-back', featureId: order.id, text: `Does it use fakeHandler? ${credential}` } as const;
    const accepted = fakeGemini({ text: reworded('Step 1 starts with the order form. What happens after you send it?') });
    const helper = createAiHelper(bundle, env, undefined, undefined, accepted.fetch);
    expect(await helper.ask(ask)).toMatchObject({ source: 'ai', reference: { file: order.steps[0]!.code.path, line: order.steps[0]!.code.highlightLine } });
    const request = JSON.stringify(accepted.requests[0]);
    expect(request).toContain('[hidden secret]');
    expect(request).not.toContain(credential);
    for (const [text, reason] of [['Step 99 saves the order.', 'traced step'], ['Step 1 calls fakeHandler().', 'traced facts']] as const) {
      const rejected = fakeGemini({ text: reworded(text) });
      // Use a different question so the accepted wording cannot be served from the cache.
      const answer = await createAiHelper(bundle, env, undefined, undefined, rejected.fetch).ask({ ...ask, text: `${ask.text} Review the ${reason}.` });
      expect(answer).toMatchObject({ source: 'template', reason: expect.stringContaining(reason) });
      expect(rejected.requests).toHaveLength(1);
    }
  });

  it('explains a whole flow from a bounded trace and falls back when citations are invented', async () => {
    const env = { GEMINI_API_KEY: 'g' };
    const ask = { kind: 'explain-flow', featureId: order.id } as const;
    const { steps, partial } = flowOverview(order);
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps.length).toBeLessThanOrEqual(4);
    expect(steps.some((step) => step.effects?.some((effect) => effect.kind === 'db-write'))).toBe(true);
    const text = `Step ${steps[0]!.number} starts the flow. Watch what the code checks at Step ${steps[1]!.number}.${partial ? ' CodeDNA could not trace the complete flow.' : ''}`;
    const accepted = fakeGemini({ text: reworded(text) });
    expect(await createAiHelper(bundle, env, undefined, undefined, accepted.fetch).ask(ask)).toMatchObject({ text, source: 'ai' });
    expect(JSON.stringify(accepted.requests[0])).not.toContain('excerpt');

    resetExplainCache();
    const rejected = fakeGemini({ text: reworded(`${text} Look at Step 999.`) });
    expect(await createAiHelper(bundle, env, undefined, undefined, rejected.fetch).ask(ask)).toMatchObject({
      source: 'template', text: expect.stringContaining('Step 1'), reason: expect.stringContaining('traced steps'),
    });
  });

  it('marks an answer cut short', () => {
    expect(replyText({ content: [{ type: 'text', text: 'Half' }] as never, stop_reason: 'max_tokens' })).toEqual({ text: 'Half…' });
  });
});

describe('the AI explorer', () => {
  const snapshot: ExploreSnapshot = {
    path: '/notes',
    elements: [
      { id: 0, tag: 'input', role: 'input', type: 'text', name: 'Note title' },
      { id: 1, tag: 'button', role: 'button', name: 'Place order' },
      { id: 2, tag: 'button', role: 'button', name: 'Delete account' },
      { id: 3, tag: 'button', role: 'button', name: 'Save note' },
    ],
    problems: [],
  };

  it('sends prior steps, reads the structured decision, and counts provider tokens', async () => {
    const { client, requests } = fakeClient({ text: JSON.stringify({ action: 'fill', element: 0, reason: 'Name the note.' }), usage: { input_tokens: 40, output_tokens: 10, cache_read_input_tokens: 2 } });
    const decider = createExploreDecider({ ANTHROPIC_API_KEY: 'k' }, client);
    if ('problem' in decider) throw new Error(decider.problem);
    const history = ['Opened /.', 'Click “Notes” on / passed. Now on /notes.'];
    const decision = await decider.decide(snapshot, history);
    expect(decision).toEqual({ action: 'fill', element: 0, reason: 'Name the note.', usage: { input: 42, output: 10 } });
    expect(JSON.stringify(requests[0])).not.toContain('placeOrder');
    expect(requests[0]).toMatchObject({ messages: [{ content: JSON.stringify({ recentSteps: history, currentPage: snapshot }) }], output_config: { format: { type: 'json_schema', schema: { required: ['action', 'element', 'reason'] } } } });
  });

  it('asks Gemini for a decision that follows the schema', async () => {
    const { fetch, requests } = fakeGemini({ text: JSON.stringify({ action: 'click', element: 3, reason: 'Save it.' }), usage: { promptTokenCount: 30, candidatesTokenCount: 5 } });
    const decider = createExploreDecider({ GEMINI_API_KEY: 'g' }, undefined, fetch);
    if ('problem' in decider) throw new Error(decider.problem);
    expect(await decider.decide(snapshot, [])).toEqual({ action: 'click', element: 3, reason: 'Save it.', usage: { input: 30, output: 5 } });
    expect(requests[0]).toMatchObject({ generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { required: ['action', 'element', 'reason'] } } });
  });

  it('never presses destructive controls or things that aren’t there', () => {
    expect(vetDecision({ action: 'click', element: 3, reason: '' }, snapshot)).toMatchObject({ name: 'Save note' });
    expect(vetDecision({ action: 'click', element: 1, reason: '' }, snapshot)).toContain('outside ordinary flow testing');
    expect(vetDecision({ action: 'click', element: 2, reason: '' }, snapshot)).toContain('outside ordinary flow testing');
    expect(vetDecision({ action: 'click', element: 9, reason: '' }, snapshot)).toContain('unavailable');
    expect(vetDecision({ action: 'fill', element: 3, reason: '' }, snapshot)).toContain('not an editable field');
  });
});

describe('AI wording (explain)', () => {
  const place = () => {
    const dir = mkdtempSync(join(tmpdir(), 'codedna-explain-'));
    return { dir, cachePath: join(dir, '.codedna', 'ai-cache.json'), reportPath: join(dir, '.codedna', 'qa-report.json') };
  };

  it('rewords a file card from engine facts, then answers from the cache', async () => {
    const { client, requests } = fakeClient({ text: JSON.stringify({ results: [{ id: 'p1', text: 'It takes the order form, checks you are signed in and saves the order.' }] }) });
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
    const { client, requests } = fakeClient({ text: JSON.stringify({ results: [{ id: 'p1', text: 'The server returned HTTP 500 while handling the order.' }] }) });
    const where = place();
    try {
      const save = order.steps.find((step) => step.stage === 'database' && step.code.path === 'app/actions/orders.ts')!;
      mkdirSync(join(where.dir, '.codedna'), { recursive: true });
      const confirmed = {
        id: 'c1', title: 'Place order', status: 'failed', featureId: order.id, caseKind: 'happy-path',
        evidence: ['private-console-value'],
        inputs: { productId: 'private-field-value' },
        steps: [{ kind: 'server', label: 'Server answers', status: 'failed', detail: 'Answered 500. private-response-value', http: { method: 'POST', url: 'http://localhost:3000/checkout?code=private-query-value', status: 500, sent: ['productId', 'quantity'] }, featureStepId: save.id }],
      };
      writeFileSync(where.reportPath, JSON.stringify({ version: 1, repoId: bundle.id, repoName: 'Snackshop', createdAt: '2026-12-02T00:00:00Z', tool: { name: 'codedna', version: '0' }, suites: [{ runner: 'flows', title: 'Flows', status: 'failed', startedAt: '', durationMs: 0, checks: [confirmed, { ...confirmed, id: 'ai', source: 'ai' }] }] }));
      const helper = createAiHelper(bundle, { ANTHROPIC_API_KEY: 'k' }, client, where);
      const answer = await helper.explain({ kind: 'broken-cause', checkId: 'c1' });
      expect(answer).toMatchObject({ source: 'ai', facts: { status: 500, fieldsSent: ['productId', 'quantity'], file: 'app/actions/orders.ts' } });
      const prompt = String((requests[0]!.messages as { content: string }[])[0]!.content);
      expect(prompt).toContain('"status": 500');
      expect(prompt).not.toMatch(/private-(?:console|field|response|query)-value|export async function/);
      expect(await helper.explain({ kind: 'broken-cause', checkId: 'nope' })).toEqual({ problem: 'CodeDNA has no facts for that here.' });
      expect(await helper.explain({ kind: 'broken-cause', checkId: 'ai' })).toHaveProperty('problem');
      expect(await helper.explain({ kind: 'broken-cause', checkId: 'c1', reportAt: '2026-12-01T00:00:00Z' })).toHaveProperty('problem');
      expect(requests).toHaveLength(1);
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
