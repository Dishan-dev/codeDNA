import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAnswer, type FactPacket } from '@codedna/shared';
import { anthropicProvider, geminiProvider, ollamaProvider, type AiProvider } from './ai/provider.js';
import { explain, explainProviderFrom, packetKey, resetExplainCache } from './explain.js';

const packet: FactPacket = {
  kind: 'file-summary',
  facts: { file: 'app/actions/orders.ts', usedInFlows: ['Place order'], receives: ['productId', 'quantity'] },
  names: ['app/actions/orders.ts', 'orders.ts', 'productId', 'quantity', 'placeOrder'],
  template: 'Server code for orders',
};

/** A stand-in for the Anthropic client: answers with the given text and counts calls. */
function fakeAnthropic(answer: string) {
  const calls: unknown[] = [];
  const reply = JSON.stringify({ results: [{ id: 'p1', text: answer }] });
  const provider: AiProvider = anthropicProvider('claude-opus-5-5', { beta: { messages: { create: async (body: unknown) => (calls.push(body), { stop_reason: 'end_turn', content: [{ type: 'text', text: reply }] }) } } } as never);
  return { provider, calls };
}

const dirs: string[] = [];
const cacheFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'codedna-ai-'));
  dirs.push(dir);
  return join(dir, '.codedna', 'ai-cache.json');
};
afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  resetExplainCache();
});

describe('explain()', () => {
  it('asks once, then answers from the cache for the same facts', async () => {
    const { provider, calls } = fakeAnthropic('It saves a new order with the productId and quantity from the form.');
    const cachePath = cacheFile();
    const first = await explain(packet, { provider, cachePath, limit: 10 });
    const again = await explain(packet, { provider, cachePath, limit: 10 });
    expect(first).toMatchObject({ source: 'ai', model: 'claude-opus-5-5', facts: packet.facts });
    expect(again).toMatchObject({ source: 'cache', text: first.text });
    expect(calls).toHaveLength(1);
    // Only the packet goes out: the fixed system prompt and the facts, never a whole file.
    const body = calls[0] as { system: string; messages: { content: string }[]; output_config: unknown };
    expect(body.messages[0]!.content).toContain('"file": "app/actions/orders.ts"');
    expect(body.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } });
    expect(JSON.parse(readFileSync(cachePath, 'utf8'))).toMatchObject({ version: 2, calls: 1 });
    expect(readFileSync(join(cachePath, '..', '.gitignore'), 'utf8')).toBe('*\n');
  });

  it('keys answers by commit, prompt version and packet, and asks again for a new commit', async () => {
    expect(packetKey(packet, 'm', 'aaa')).not.toBe(packetKey(packet, 'm', 'bbb'));
    expect(packetKey(packet, 'm', 'aaa')).toBe(packetKey({ ...packet, facts: { ...packet.facts } }, 'm', 'aaa'));
    const { provider, calls } = fakeAnthropic('It saves orders.');
    const cachePath = cacheFile();
    await explain(packet, { provider, cachePath, limit: 10, commit: 'aaa' });
    await explain(packet, { provider, cachePath, limit: 10, commit: 'aaa' });
    await explain(packet, { provider, cachePath, limit: 10, commit: 'bbb' });
    expect(calls).toHaveLength(2);
  });

  it('asks once when the same packet is wanted twice at the same moment, and keeps every answer of a batch', async () => {
    const { provider, calls } = fakeAnthropic('It saves orders.');
    const cachePath = cacheFile();
    const other = { ...packet, facts: { ...packet.facts, file: 'app/actions/orders.ts', extra: 1 } };
    const [one, two, three] = await Promise.all([explain(packet, { provider, cachePath, limit: 10 }), explain(packet, { provider, cachePath, limit: 10 }), explain(other, { provider, cachePath, limit: 10 })]);
    expect([one.source, two.source]).toEqual(['ai', 'ai']);
    expect(three.source).toBe('template'); // the fake only answers p1, so the second packet of the batch has no answer
    expect(calls).toHaveLength(1);
    resetExplainCache();
    // Read back from disk: the answer was written, and nothing was lost to a race.
    expect(await explain(packet, { provider, cachePath, limit: 10 })).toMatchObject({ source: 'cache' });
    expect(JSON.parse(readFileSync(cachePath, 'utf8'))).toMatchObject({ version: 2, calls: 2 });
  });

  it('throws away an answer that names something the engine didn’t find', async () => {
    const { provider } = fakeAnthropic('It calls `chargeCard` in lib/stripe.ts before saving.');
    const result = await explain(packet, { provider, cachePath: cacheFile(), limit: 10 });
    expect(result).toMatchObject({ source: 'template', text: 'Server code for orders' });
    expect(result.source === 'template' && result.reason).toContain('traced facts');
  });

  it('stops at the per-repo limit and shows the template', async () => {
    const { provider, calls } = fakeAnthropic('It saves orders.');
    const cachePath = cacheFile();
    await explain(packet, { provider, cachePath, limit: 1 });
    const over = await explain({ ...packet, facts: { ...packet.facts, other: 1 } }, { provider, cachePath, limit: 1 });
    expect(over).toMatchObject({ source: 'template', reason: expect.stringContaining('limit of 1') });
    expect(calls).toHaveLength(1);
  });

  it('falls back to the template when the model fails', async () => {
    const provider = anthropicProvider('claude-opus-5-5', { beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } } as never);
    expect(await explain(packet, { provider, limit: 5 })).toMatchObject({ source: 'template', reason: 'The AI declined to answer this one.' });
  });

  it('talks to Ollama on this computer', async () => {
    const asked: string[] = [];
    const provider = ollamaProvider('llama3.2', 'http://localhost:11434', (async (url: string) => (asked.push(url), new Response(JSON.stringify({ message: { content: JSON.stringify({ results: [{ id: 'p1', text: 'It saves the order.' }] }) } })))) as unknown as typeof fetch);
    expect(await explain(packet, { provider, limit: 5 })).toMatchObject({ source: 'ai', text: 'It saves the order.', model: 'llama3.2' });
    expect(asked).toEqual(['http://localhost:11434/api/chat']);
  });

  it('talks to Gemini with the key in a header, never in the URL', async () => {
    const asked: { url: string; init: RequestInit }[] = [];
    const provider = geminiProvider('secret-key', 'gemini-3.6-flash', (async (url: string, init: RequestInit) => (asked.push({ url, init }), new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: JSON.stringify({ results: [{ id: 'p1', text: 'It saves the order.' }] }) }] }, finishReason: 'STOP' }] })))) as unknown as typeof fetch);
    expect(await explain(packet, { provider, limit: 5 })).toMatchObject({ source: 'ai', text: 'It saves the order.', model: 'gemini-3.6-flash' });
    expect(asked[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent');
    expect(asked[0]!.url).not.toContain('secret-key');
    expect((asked[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key');
    expect(JSON.parse(String(asked[0]!.init.body))).toMatchObject({ systemInstruction: { parts: [{ text: expect.any(String) }] }, generationConfig: { thinkingConfig: { thinkingLevel: 'low' }, responseMimeType: 'application/json', responseJsonSchema: { required: ['results'] } } });
  });

  it('says plainly when Gemini refuses the key or declines', async () => {
    const answering = (status: number, body: unknown = {}) => geminiProvider('k', 'gemini-3.6-flash', (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch);
    expect(await explain(packet, { provider: answering(403), limit: 5 })).toMatchObject({ source: 'template', reason: expect.stringContaining('GEMINI_API_KEY') });
    expect(await explain(packet, { provider: answering(404), limit: 5 })).toMatchObject({ reason: expect.stringContaining('CODEDNA_GEMINI_MODEL') });
    expect(await explain(packet, { provider: answering(200, { promptFeedback: { blockReason: 'SAFETY' } }), limit: 5 })).toMatchObject({ reason: 'The AI declined to answer this one.' });
  });

  it('shows the traced explanation immediately when busy Gemini requests a long wait', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(null, { status: 503, headers: { 'Retry-After': '120' } });
    };
    const provider = geminiProvider('test-key', 'gemini-3.6-flash', mockFetch);
    const result = await explain(packet, { provider, limit: 5 });
    expect(result).toEqual({ source: 'template', text: packet.template, reason: 'Gemini is temporarily unavailable (503). Try again in a moment.' });
    const other = { ...packet, facts: { ...packet.facts, usedInFlows: ['Edit order'] } };
    expect(await explain(other, { provider, limit: 5 })).toMatchObject({ source: 'template', reason: result.source === 'template' && result.reason });
    expect(calls).toBe(1);
  });

  it('falls back with a timeout message when a Gemini response body stalls', async () => {
    const mockFetch: typeof fetch = async () => new Response(new ReadableStream({
      start(controller) {
        controller.error(new DOMException('The response exceeded its deadline', 'TimeoutError'));
      },
    }));
    const provider = geminiProvider('test-key', 'gemini-3.6-flash', mockFetch);
    expect(await explain(packet, { provider, limit: 5 })).toEqual({
      source: 'template',
      text: packet.template,
      reason: 'Gemini took too long to answer. Try again in a moment.',
    });
  });

  it.each([
    ['ENOTFOUND', 'could not resolve the Gemini API address'],
    ['SELF_SIGNED_CERT_IN_CHAIN', 'could not establish a secure connection to Gemini'],
  ])('reports Gemini connection errors safely (%s)', async (code, message) => {
    const mockFetch: typeof fetch = async () => {
      const cause = Object.assign(new Error('private connection diagnostics'), { code });
      throw new TypeError('fetch failed', { cause });
    };
    const provider = geminiProvider('test-key', 'gemini-3.6-flash', mockFetch);
    const result = await explain(packet, { provider, limit: 5 });
    expect(result).toMatchObject({ source: 'template', reason: expect.stringContaining(message) });
    expect(JSON.stringify(result)).not.toContain('private connection diagnostics');
  });

  it('picks the provider from the environment, off by default without a key', () => {
    expect(explainProviderFrom({ GEMINI_API_KEY: 'g' })).toMatchObject({ provider: { kind: 'gemini', model: 'gemini-3.6-flash' }, label: 'Google Gemini (gemini-3.6-flash)' });
    expect(explainProviderFrom({ GOOGLE_API_KEY: 'g', CODEDNA_GEMINI_MODEL: 'gemini-3.8-flash' }, {})).toMatchObject({ provider: { kind: 'gemini', model: 'gemini-3.8-flash' } });
    expect(explainProviderFrom({ ANTHROPIC_API_KEY: 'k', GEMINI_API_KEY: 'g' })).toMatchObject({ provider: { kind: 'gemini' } });
    expect(explainProviderFrom({ ANTHROPIC_API_KEY: 'k', GEMINI_API_KEY: 'g', CODEDNA_AI_PROVIDER: 'anthropic' }, {})).toMatchObject({ provider: { kind: 'anthropic' } });
    expect(explainProviderFrom({ GEMINI_API_KEY: 'g' }, { provider: 'gemini', model: 'gemini-3.8-flash' })).toMatchObject({ provider: { kind: 'gemini', model: 'gemini-3.8-flash' } });
    expect(explainProviderFrom({}, { provider: 'gpt' })).toMatchObject({ problem: expect.stringContaining('gpt') });
    expect(explainProviderFrom({ CODEDNA_AI_PROVIDER: 'gemini' }, {})).toMatchObject({ problem: expect.stringContaining('GEMINI_API_KEY') });
    expect(explainProviderFrom({})).toHaveProperty('problem');
    expect(explainProviderFrom({ ANTHROPIC_API_KEY: 'k', CODEDNA_AI: 'off' })).toHaveProperty('problem');
    expect(explainProviderFrom({ ANTHROPIC_API_KEY: 'k' })).toMatchObject({ provider: { kind: 'anthropic', model: 'claude-opus-5-5' } });
    expect(explainProviderFrom({ ANTHROPIC_API_KEY: 'k', CODEDNA_AI_MODEL: 'claude-haiku-5-5' })).toMatchObject({ provider: { model: 'claude-haiku-5-5' } });
    expect(explainProviderFrom({ CODEDNA_AI_PROVIDER: 'ollama' }, {})).toMatchObject({ provider: { kind: 'ollama', model: 'llama3.2' } });
    expect(explainProviderFrom({ CODEDNA_AI_PROVIDER: 'ollama', OLLAMA_HOST: 'http://gpu.example.com:11434' }, {})).toHaveProperty('problem');
  });
});

describe('the output check', () => {
  it('lets through plain words and known names, and catches made-up ones', () => {
    expect(checkAnswer('It saves the order with productId and quantity.', packet)).toEqual({ ok: true });
    expect(checkAnswer('It saves the order from orders.ts.', packet)).toEqual({ ok: true });
    expect(checkAnswer('It writes to db/schema.prisma via saveOrder.', packet)).toMatchObject({ ok: false, unknown: expect.arrayContaining(['db/schema.prisma', 'saveOrder']) });
    expect(checkAnswer('It opens /admin/orders.', packet)).toMatchObject({ ok: false, unknown: ['/admin/orders'] });
  });
});
