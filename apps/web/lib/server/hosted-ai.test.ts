import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resetExplainCache } from '@codedna/node';
import { flowOverview, type RepoBundle } from '@codedna/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createHostedAi } from './hosted-ai';

const bundle = JSON.parse(readFileSync(join(process.cwd(), 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
const feature = bundle.features.find(({ title }) => title === 'Place order')!;
const approved = {
  ask: { kind: 'explain-flow', featureId: feature.id },
  consent: true,
  snapshotId: bundle.plan.snapshotId,
  revision: bundle.revision ?? null,
};

function request(body: unknown = approved, origin = 'https://codedna.test') {
  return new Request('https://codedna.test/api/ai/snackshop', { method: 'POST', body: JSON.stringify(body), headers: { origin, 'content-type': 'application/json' } });
}

function mockGemini() {
  const calls: { body: string; key: string | null }[] = [];
  const { steps, partial } = flowOverview(feature);
  const text = `Step ${steps[0]!.number} begins the order. Watch the next action at Step ${steps[1]!.number}.${partial ? ' CodeDNA could not follow the complete flow.' : ''}`;
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    calls.push({ body: String(init?.body), key: new Headers(init?.headers).get('x-goog-api-key') });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ results: [{ id: 'p1', text }] }) }] } }] });
  };
  const ai = createHostedAi({ CODEDNA_HOSTED_AI: 'on', GEMINI_API_KEY: 'server-key-for-test' }, { fetch });
  return { ai, calls };
}

beforeEach(resetExplainCache);

describe('hosted AI tutor', () => {
  it('requires the deployment to enable shared AI even when a key exists', async () => {
    const ai = createHostedAi({ GEMINI_API_KEY: 'server-key-for-test' });
    expect(await ai.status().json()).toEqual({ enabled: false });
    expect((await ai.post(request(), async () => bundle)).status).toBe(503);
  });

  it('rejects cross-origin transfers, missing consent and changed project revisions', async () => {
    const { ai, calls } = mockGemini();
    const load = async () => bundle;
    expect((await ai.post(request(approved, 'https://other.test'), load)).status).toBe(403);
    expect((await ai.post(request({ ...approved, consent: false }), load)).status).toBe(400);
    expect((await ai.post(request({ ...approved, revision: 'old' }), load)).status).toBe(409);
    expect((await ai.post(request(), async () => ({ ...bundle, source: 'local' }))).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('uses the shared key and rebuilds facts from the public bundle', async () => {
    const { ai, calls } = mockGemini();
    expect(await ai.status().json()).toEqual({ enabled: true, provider: 'Google Gemini', model: 'gemini-3.1-flash-lite' });
    const response = await ai.post(request({ ...approved, facts: { action: 'invented client action' } }), async () => bundle);
    const result = await response.json();
    expect(result).toMatchObject({ source: 'ai', reference: { file: feature.steps[0]!.code.path, line: feature.steps[0]!.code.highlightLine } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.key).toBe('server-key-for-test');
    expect(calls[0]?.body).toContain('Place order');
    expect(calls[0]?.body).not.toMatch(/invented client action|excerpt|server-key-for-test/);
    expect(JSON.stringify(result)).not.toContain('server-key-for-test');
  });

  it('checks the forwarded request against the public host when Next rewrites the URL', async () => {
    const { ai } = mockGemini();
    const post = new Request('http://127.0.0.1:3000/api/ai/snackshop', {
      method: 'POST',
      headers: { host: 'codedna.test', origin: 'https://codedna.test', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify(approved),
    });
    expect((await ai.post(post, async () => bundle)).status).toBe(200);
    const crossSite = new Request('http://127.0.0.1:3000/api/ai/snackshop', {
      method: 'POST',
      headers: { host: 'codedna.test', origin: 'https://codedna.test', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      body: JSON.stringify(approved),
    });
    expect((await ai.post(crossSite, async () => bundle)).status).toBe(403);
  });

  it('shows the traced explanation after the per-visitor request limit', async () => {
    const { ai, calls } = mockGemini();
    const load = async () => bundle;
    for (let index = 0; index < 4; index += 1) await ai.post(request(), load);
    expect(await (await ai.post(request(), load)).json()).toMatchObject({ source: 'template', text: expect.stringContaining('Step 1'), reason: expect.stringContaining('request limit') });
    expect(calls).toHaveLength(1);
  });
});
