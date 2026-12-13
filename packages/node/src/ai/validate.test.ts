import { describe, expect, it } from 'vitest';
import type { RewordPacket, RewordSchema } from './provider.js';
import { validateRewordResults } from './validate.js';

const schema: RewordSchema = { fields: { name: { description: 'A short name.', maxLength: 20 }, summary: { description: 'Two sentences.' } } };
const packets: RewordPacket[] = ['p1', 'p2'].map((id) => ({ id, facts: {}, ask: 'Name it.' }));
const SHAPE = 'The AI’s answer wasn’t in the shape CodeDNA asked for.';

describe('validateRewordResults', () => {
  it('keeps answers that follow the schema, in packet order, trimmed', () => {
    const raw = { results: [{ id: 'p2', name: 'Orders', summary: 'Places orders.' }, { id: 'p1', name: ' Sign in ', summary: 'Signs you in.' }] };
    expect(validateRewordResults(raw, packets, schema)).toEqual([
      { id: 'p1', fields: { name: 'Sign in', summary: 'Signs you in.' } },
      { id: 'p2', fields: { name: 'Orders', summary: 'Places orders.' } },
    ]);
  });

  it('rejects a reply that is not { results: [...] }', () => {
    for (const raw of [null, 'text', [], { results: 'no' }, { answers: [] }]) expect(validateRewordResults(raw, packets, schema)).toEqual(packets.map((packet) => ({ id: packet.id, problem: SHAPE })));
  });

  it('rejects missing, empty or non-string fields, and over-long ones', () => {
    const raw = { results: [{ id: 'p1', name: 'Orders' }, { id: 'p2', name: 'A name that is far too long for this', summary: 'x' }] };
    expect(validateRewordResults(raw, packets, schema)).toEqual([
      { id: 'p1', problem: SHAPE },
      { id: 'p2', problem: 'The AI’s answer was longer than CodeDNA allows.' },
    ]);
    expect(validateRewordResults({ results: [{ id: 'p1', name: '   ', summary: 'x' }] }, packets.slice(0, 1), schema)).toEqual([{ id: 'p1', problem: SHAPE }]);
    expect(validateRewordResults({ results: [{ id: 'p1', name: 3, summary: 'x' }] }, packets.slice(0, 1), schema)).toEqual([{ id: 'p1', problem: SHAPE }]);
  });

  it('ignores answers for ids it never sent, and uses neither of two answers for one id', () => {
    const raw = { results: [{ id: 'p9', name: 'Ghost', summary: 'x' }, { id: 'p1', name: 'A', summary: 'x' }, { id: 'p1', name: 'B', summary: 'y' }] };
    expect(validateRewordResults(raw, packets, schema)).toEqual([
      { id: 'p1', problem: SHAPE },
      { id: 'p2', problem: 'The AI gave no answer for this one.' },
    ]);
  });
});
