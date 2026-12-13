import { describe, expect, it } from 'vitest';
import { knownCause, listWords } from './plain.js';
import type { QaCheck } from './qa.js';

const failed = (extra: Partial<QaCheck>): QaCheck => ({ id: 'x', title: 'x', status: 'failed', ...extra });
const ruleOf = (extra: Partial<QaCheck>) => knownCause(failed(extra))?.rule;

describe('known causes of common failures', () => {
  it('recognises database errors by their codes and messages', () => {
    expect(ruleOf({ evidence: ['PrismaClientKnownRequestError: Foreign key constraint failed on the field: `userId`'] })).toBe('prisma-foreign-key');
    expect(ruleOf({ evidence: ['Invalid `prisma.user.create()` invocation: Unique constraint failed on the fields: (`email`)'] })).toBe('unique');
    expect(ruleOf({ evidence: ['P2025 An operation failed because it depends on one or more records that were required but not found. Record to update not found.'] })).toBe('record-not-found');
    expect(ruleOf({ evidence: ["P1001: Can't reach database server at `localhost:5432`"] })).toBe('database-unreachable');
  });

  it('recognises code errors', () => {
    expect(ruleOf({ evidence: ["TypeError: Cannot read properties of undefined (reading 'id')"] })).toBe('undefined-value');
    expect(ruleOf({ evidence: ['ZodError: Expected number, received string'] })).toBe('validation');
    expect(ruleOf({ evidence: ['SyntaxError: Unexpected token < in JSON at position 0'] })).toBe('not-json');
    expect(ruleOf({ evidence: ['Error: Hydration failed because the initial UI does not match what was rendered on the server.'] })).toBe('hydration');
    expect(ruleOf({ evidence: ['Missing STRIPE_SECRET_KEY'] })).toBe('missing-setting');
  });

  it('falls back to the HTTP answer, then to the kind of case', () => {
    expect(ruleOf({ steps: [{ kind: 'server', label: 'Server answers', status: 'failed', http: { method: 'POST', url: '/x', status: 404 } }] })).toBe('status-not-found');
    expect(ruleOf({ evidence: ['500 POST http://localhost:3000/checkout'] })).toBe('status-server-error');
    expect(ruleOf({ caseKind: 'double-submit', detail: 'It was saved twice.' })).toBe('case-double-submit');
    expect(knownCause(failed({ caseKind: 'empty' }))).toBeUndefined();
    expect(knownCause(failed({ caseKind: 'empty', detail: 'It accepted empty data: the server said OK and no message was shown.' }))?.fix).toContain('on the server');
  });

  it('prefers the specific database error over the plain 500 it came with', () => {
    expect(ruleOf({ evidence: ['500 POST http://localhost:3000/checkout', 'Foreign key constraint failed'] })).toBe('prisma-foreign-key');
  });

  it('says nothing when no pattern fits, rather than guessing', () => {
    expect(knownCause(failed({ detail: 'Something odd happened.' }))).toBeUndefined();
  });
});

describe('listWords', () => {
  it('joins with commas and “and”', () => {
    expect(listWords(['a'])).toBe('a');
    expect(listWords(['a', 'b'])).toBe('a and b');
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
