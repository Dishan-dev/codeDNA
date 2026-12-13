import { describe, expect, it } from 'vitest';
import type { AiProvider, RewordPacket, RewordSchema } from './provider.js';
import { createRewordQueue, defaultQueueOptions, matchResults, type QueueOptions } from './queue.js';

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

const echo = (packets: readonly RewordPacket[]) => ({ results: packets.map((item) => ({ id: item.id, text: `About ${item.id}` })) });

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
    expect(calls.map((batch) => batch.map((item) => item.id))).toEqual([['a', 'b', 'c'], ['d']]);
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

  it('matches answers back by id, and notices a missing one', () => {
    expect(matchResults({ results: [{ id: 'b', text: 'B' }, { id: 'a', text: 'A' }] }, [packet('a'), packet('b'), packet('c')], schema)).toEqual([
      { id: 'a', fields: { text: 'A' } },
      { id: 'b', fields: { text: 'B' } },
      { id: 'c', problem: 'The AI gave no answer for this one.' },
    ]);
  });

  it('defaults to a free-tier-safe pace for Gemini, configurable from the environment', () => {
    expect(defaultQueueOptions('gemini')).toMatchObject({ rpm: 10, batchSize: 8 });
    expect(defaultQueueOptions('gemini', { CODEDNA_AI_RPM: '4', CODEDNA_AI_BATCH: '2' })).toMatchObject({ rpm: 4, batchSize: 2 });
    expect(defaultQueueOptions('anthropic', { CODEDNA_AI_RPM: 'lots' })).toMatchObject({ rpm: 50 });
  });
});
