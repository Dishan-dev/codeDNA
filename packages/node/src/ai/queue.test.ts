import { describe, expect, it } from 'vitest';
import { GeminiError, geminiProblem } from '../gemini.js';
import { geminiProvider, type AiProvider, type RewordPacket, type RewordSchema } from './provider.js';
import { createRewordQueue, defaultQueueOptions, type QueueOptions } from './queue.js';

const schema: RewordSchema = { fields: { text: { description: 'Plain words.' } } };
const packet = (id: string): RewordPacket => ({ id, facts: { file: `${id}.ts` }, ask: 'Say what it does.' });

/** A clock that only moves when the queue sleeps, so tests are instant and exact. */
function fakeTime() {
  let time = 1_000_000;
  const slept: number[] = [];
  return { now: () => time, sleep: async (ms: number) => void (slept.push(ms), (time += ms)), slept, advance: (ms: number) => (time += ms) };
}

const rateLimited = () => Object.assign(new Error('Gemini answered 429.'), { status: 429 });

function fakeProvider(answer: (packets: readonly RewordPacket[], call: number) => unknown) {
  const calls: (readonly RewordPacket[])[] = [];
  const provider: AiProvider = {
    kind: 'gemini',
    model: 'gemini-3.6-flash',
    label: 'Google Gemini (gemini-3.6-flash)',
    reword: async (packets) => {
      calls.push(packets);
      const reply = answer(packets, calls.length);
      if (reply instanceof Error) throw reply;
      return { raw: reply };
    },
  };
  return { provider, calls };
}

/** Answers each packet by the id it was sent with, naming the file in its facts. */
const echo = (packets: readonly RewordPacket[]) => ({ results: packets.map((item) => ({ id: item.id, text: `About ${String(item.facts.file).replace('.ts', '')}` })) });

function options(time: ReturnType<typeof fakeTime>, extra: Partial<QueueOptions> = {}): QueueOptions {
  return { rpm: 10, batchSize: 3, batchWindowMs: 5, maxRetries: 2, backoffMs: 1_000, timeoutMs: 1_000, cooldownMs: 60_000, now: time.now, sleep: time.sleep, random: () => 0, ...extra };
}

describe('the reword queue', () => {
  it('sends packets that arrive together in one request, split by batch size', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider(echo);
    const queue = createRewordQueue(provider, options(time));
    const results = await Promise.all(['a', 'b', 'c', 'd'].map((id) => queue.reword(packet(id), schema)));
    expect(results).toEqual(['a', 'b', 'c', 'd'].map((id) => ({ id, fields: { text: `About ${id}` } })));
    expect(calls.map((batch) => batch.map((item) => item.facts.file))).toEqual([['a.ts', 'b.ts', 'c.ts'], ['d.ts']]);
    // The request carries short ids; answers still come back to the right packet.
    expect(calls[0]!.map((item) => item.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('stays under the per-minute limit by waiting', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider(echo);
    const queue = createRewordQueue(provider, options(time, { rpm: 2, batchSize: 1 }));
    await Promise.all(['a', 'b', 'c'].map((id) => queue.reword(packet(id), schema)));
    expect(calls).toHaveLength(3);
    // The third request waited for the first to leave the one-minute window.
    expect(time.slept.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(60_000);
  });

  it('waits longer after each 429, then answers', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider((packets, call) => (call < 3 ? rateLimited() : echo(packets)));
    const queue = createRewordQueue(provider, options(time));
    expect(await queue.reword(packet('a'), schema)).toEqual({ id: 'a', fields: { text: 'About a' } });
    expect(calls).toHaveLength(3);
    expect(time.slept.filter((ms) => ms >= 1_000)).toEqual([1_000, 2_000]);
  });

  it('retries Gemini 503s using Retry-After and exponential backoff', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider((packets, call) => (
      call < 3 ? new GeminiError('Unavailable', 503, call === 1 ? 1_500 : undefined) : echo(packets)
    ));
    const queue = createRewordQueue(provider, options(time));
    expect(await queue.reword(packet('a'), schema)).toEqual({ id: 'a', fields: { text: 'About a' } });
    expect(calls).toHaveLength(3);
    expect(time.slept).toEqual([1_500, 2_000]);
  });

  it('retries an interrupted Gemini connection once', async () => {
    const time = fakeTime();
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      const cause = Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' });
      throw new TypeError('fetch failed', { cause });
    };
    const provider = geminiProvider('test-key', 'gemini-3.6-flash', mockFetch);
    const queue = createRewordQueue(provider, options(time), (error) => geminiProblem(error)!);
    expect(await queue.reword(packet('a'), schema)).toMatchObject({ problem: expect.stringContaining('connection to Gemini was interrupted') });
    expect(calls).toBe(2);
    expect(time.slept).toEqual([1_000]);
  });

  it('stops after two 503 retries and pauses queued requests until the cooldown ends', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider((packets, call) => call <= 3 ? new GeminiError('Unavailable', 503) : echo(packets));
    const queue = createRewordQueue(provider, options(time, { batchSize: 1, maxRetries: 3 }), (error) => geminiProblem(error)!);
    const [first, pending] = await Promise.all([queue.reword(packet('a'), schema), queue.reword(packet('b'), schema)]);
    expect(first).toMatchObject({ problem: expect.stringContaining('temporarily unavailable') });
    expect(pending).toMatchObject({ problem: expect.stringContaining('temporarily unavailable') });
    expect(calls).toHaveLength(3);
    time.advance(60_001);
    expect(await queue.reword(packet('c'), schema)).toEqual({ id: 'c', fields: { text: 'About c' } });
    expect(calls).toHaveLength(4);
  });

  it('gives up quietly when the limit stays reached, and stops asking for a while', async () => {
    const time = fakeTime();
    const { provider, calls } = fakeProvider(() => rateLimited());
    const queue = createRewordQueue(provider, options(time));
    const first = await queue.reword(packet('a'), schema);
    expect(first).toMatchObject({ id: 'a', problem: expect.stringContaining('free limit') });
    expect(calls).toHaveLength(3);
    expect(queue.coolingDown()).toBe(true);
    expect(await queue.reword(packet('b'), schema)).toMatchObject({ problem: expect.stringContaining('free limit') });
    expect(calls).toHaveLength(3);
    time.advance(61_000);
    expect(queue.coolingDown()).toBe(false);
  });

  it('turns any other failure into a plain problem for each packet, never a thrown error', async () => {
    const time = fakeTime();
    const { provider } = fakeProvider(() => new Error('socket hang up'));
    const queue = createRewordQueue(provider, options(time), () => 'Couldn’t reach the AI service.');
    expect(await Promise.all([queue.reword(packet('a'), schema), queue.reword(packet('b'), schema)])).toEqual([
      { id: 'a', problem: 'Couldn’t reach the AI service.' },
      { id: 'b', problem: 'Couldn’t reach the AI service.' },
    ]);
  });

  it('defaults to a free-tier-safe pace for Gemini, configurable from the environment', () => {
    expect(defaultQueueOptions('gemini')).toMatchObject({ rpm: 10, batchSize: 8, timeoutMs: 90_000 });
    expect(defaultQueueOptions('gemini', { CODEDNA_AI_RPM: '4', CODEDNA_AI_BATCH: '2', CODEDNA_AI_TIMEOUT_MS: '110000' })).toMatchObject({ rpm: 4, batchSize: 2, timeoutMs: 110_000 });
    expect(defaultQueueOptions('anthropic', { CODEDNA_AI_RPM: 'lots' })).toMatchObject({ rpm: 50, timeoutMs: 45_000 });
  });
});
