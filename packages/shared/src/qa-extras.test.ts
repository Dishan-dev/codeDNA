import { describe, expect, it } from 'vitest';
import type { Feature } from './analysis.js';
import { aiPromptFor, readAiAsk } from './ai.js';
import { playwrightTestFor } from './qa-export.js';
import { bugLessonFor, bugLessonsFrom } from './qa-lessons.js';
import { qaFlowKindOf, qaPlanFor, ruleText } from './qa-plan.js';

const code = (path: string, line: number, excerpt: string) => ({ path, startLine: line, endLine: line + excerpt.split('\n').length - 1, highlightLine: line, excerpt });
const signup: Feature = {
  id: 'f1',
  key: 'k1',
  contentHash: 'h',
  title: 'Sign up',
  page: '/signup',
  entry: code('app/signup/page.tsx', 3, '<form action={signUp}>'),
  entryKind: 'form-action',
  steps: [
    { id: 's1', title: 'You press “Create account”', stage: 'form', plain: 'You send the form.', code: code('app/signup/page.tsx', 3, '<form action={signUp}>'), concepts: [], confidence: 'resolved', depth: 0 },
    { id: 's2', title: 'Sends the data to the server', stage: 'request', plain: 'The data travels.', code: code('app/signup/page.tsx', 3, '<form action={signUp}>'), concepts: [], confidence: 'conventional', depth: 0 },
    { id: 's3', title: 'Checks the data with SignupSchema', stage: 'check', plain: 'Checks.', code: code('app/actions.ts', 6, 'const parsed = SignupSchema.safeParse(data);'), concepts: ['validation'], confidence: 'conventional', depth: 1 },
    { id: 's4', title: 'Saves a new user', stage: 'database', plain: 'Saves.', code: code('app/actions.ts', 8, 'await prisma.user.create({ data });'), concepts: ['database'], confidence: 'conventional', depth: 1 },
    { id: 's5', title: 'Sends you to /welcome', stage: 'screen', plain: 'Goes on.', code: code('app/actions.ts', 9, "redirect('/welcome');"), concepts: ['navigation'], confidence: 'conventional', depth: 1 },
  ],
  branches: [{ id: 'b1', stepId: 's3', condition: 'if (!parsed.success)', outcomes: [] }],
  effects: [
    { kind: 'validation', label: 'validates with SignupSchema', stepId: 's3', confidence: 'conventional' },
    { kind: 'db-write', label: 'writes user', stepId: 's4', confidence: 'conventional' },
    { kind: 'redirect', label: 'redirects to /welcome', stepId: 's5', confidence: 'conventional' },
  ],
  rules: [
    { field: 'email', kind: 'email', source: 'email: z.string().email()', code: code('lib/schema.ts', 3, 'email: z.string().email(),') },
    { field: 'password', kind: 'min-length', value: 8, source: 'password: z.string().min(8)', code: code('lib/schema.ts', 4, 'password: z.string().min(8),') },
  ],
  difficulty: 2,
  partial: false,
};
const plan = qaPlanFor(signup);

describe('QA plans from the code’s own rules', () => {
  it('knows what kind of flow it is and words the rules plainly', () => {
    expect(qaFlowKindOf(signup)).toBe('signup');
    expect(ruleText(signup.rules![1]!)).toBe('“password” needs at least 8 characters');
    expect(plan.cases.map((item) => item.kind)).toEqual(['reach', 'happy-path', 'empty', 'wrong-format', 'boundary', 'too-long', 'emoji-unicode', 'double-submit', 'duplicate']);
    expect(plan.cases.find((item) => item.kind === 'boundary')?.expected).toContain('“password” needs at least 8 characters');
    expect(plan.cases.find((item) => item.kind === 'wrong-format')?.expected).toContain('“email” must be an email address');
    expect(plan.cases.find((item) => item.kind === 'duplicate')?.expected).toContain('already registered');
  });

  it('adds a signed-out case when the flow checks sign-in', () => {
    const guarded = { ...signup, branches: [...signup.branches, { id: 'b2', stepId: 's3', condition: 'if (!session)', outcomes: [] }] };
    const signedOut = qaPlanFor(guarded).cases.find((item) => item.kind === 'signed-out');
    expect(signedOut?.expected).toContain('“!session”');
  });
});

describe('Copy as Playwright test', () => {
  it('types what the run typed and asserts what the code says', () => {
    const test = playwrightTestFor({
      feature: signup,
      plan,
      caseKind: 'happy-path',
      caseTitle: 'Filled in properly',
      expected: 'It lands on /welcome.',
      check: { inputs: { Email: 'qa+1@example.test', Bio: 'xxxxxxxxxxxxxxxxxxxx… (5000 characters)' } },
      appUrl: 'http://localhost:4000',
    });
    expect(test).toContain("import { test, expect } from '@playwright/test';");
    expect(test).toContain("await page.goto('http://localhost:4000/signup');");
    expect(test).toContain("page.getByRole('button', { name: 'Create account', exact: true })");
    expect(test).toContain(".fill('qa+1@example.test');");
    expect(test).toContain(".fill('x'.repeat(5000));");
    expect(test).toContain('await expect(page).toHaveURL(new RegExp(');
    expect(test).toContain('// The code: app/actions.ts:9');
  });

  it('expects a message for values past the limit, from the rules when it hasn’t run', () => {
    const test = playwrightTestFor({ feature: signup, plan, caseKind: 'boundary', caseTitle: 'Just past the limits', expected: 'Refused.' });
    expect(test).toContain(".fill('xxxxxxx');");
    expect(test).toContain("page.getByRole('alert')");
  });
});

describe('bug lessons', () => {
  it('turns accepted bad data into a validation lesson that points at the rule', () => {
    const lesson = bugLessonFor({ id: 'flow:f1:empty', title: 'Sign up — Sent empty', status: 'failed', caseKind: 'empty', featureId: 'f1', detail: 'It accepted empty data: the server said OK and no message was shown.' }, signup);
    expect(lesson).toMatchObject({ conceptId: 'validation', title: 'Sign up accepts data it should refuse', code: { path: 'lib/schema.ts' } });
    expect(lesson!.question.options.map((option) => option.id)).toContain(lesson!.question.answerId);
    expect(lesson!.question.options).toHaveLength(3);
  });

  it('skips passes and checks with nothing to learn, worst first', () => {
    const lessons = bugLessonsFrom(
      {
        suites: [
          {
            runner: 'flows',
            title: 'Flows',
            status: 'failed',
            startedAt: '',
            durationMs: 0,
            checks: [
              { id: 'a', title: 'A', status: 'passed', caseKind: 'empty', featureId: 'f1' },
              { id: 'b', title: 'B', status: 'warning', caseKind: 'double-submit', featureId: 'f1', detail: 'Pressing twice sent 2 requests.' },
              { id: 'c', title: 'C', status: 'failed', caseKind: 'too-long', featureId: 'f1', detail: 'The server failed on this input.' },
              { id: 'd', title: 'D', status: 'warning', caseKind: 'reach', featureId: 'f1', detail: 'Not visible.' },
            ],
          },
        ],
      },
      [signup],
    );
    expect(lessons.map((lesson) => [lesson.id, lesson.conceptId])).toEqual([
      ['c', 'server-action'],
      ['b', 'state'],
    ]);
  });
});

describe('AI prompts', () => {
  const bundle = { features: [signup], plan: { conceptUses: [] } };
  it('builds a tutor packet from traced facts without sending the excerpt or a credential', () => {
    expect(readAiAsk({ kind: 'ask-line', path: 'app/actions.ts', line: 8 })).toEqual({ kind: 'ask-line', path: 'app/actions.ts', line: 8 });
    expect(readAiAsk({ kind: 'explain-back', featureId: 'f1', text: 'x'.repeat(3000) })).toContain('under');
    const fakeToken = `github_pat_${'example_'.repeat(8)}`;
    const line = aiPromptFor(bundle, { kind: 'ask-line', path: 'app/actions.ts', line: 8, question: `Why await? ${fakeToken}` });
    expect(line).toMatchObject({ packet: { facts: { action: 'Saves a new user', file: 'app/actions.ts', line: 8, requestedLine: 8 }, context: 'Why await? [hidden secret]' } });
    expect(JSON.stringify(line)).not.toContain('await prisma.user.create({ data });');
    expect(JSON.stringify(line)).not.toContain(fakeToken);
    expect(aiPromptFor(bundle, { kind: 'ask-line', path: 'app/secret.ts', line: 1 })).toEqual({ problem: 'CodeDNA doesn’t show that line, so it can’t be asked about.' });
    const back = aiPromptFor(bundle, { kind: 'explain-back', featureId: 'f1', text: 'It saves the user.' });
    expect(back).toMatchObject({ packet: { facts: { steps: expect.arrayContaining([expect.objectContaining({ number: 4, action: 'Saves a new user' })]) }, context: 'It saves the user.' } });
  });
});
