import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { Feature } from './analysis.js';
import type { QaCaseKind } from './qa.js';
import { playwrightTestFor } from './qa-export.js';
import { playwrightSpecFor } from './qa-spec.js';
import { qaPlanFor } from './qa-plan.js';

/** Syntax errors TypeScript finds in a generated file (types aren't checked: @playwright/test isn't installed here). */
function syntaxErrors(source: string): string[] {
  const output = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  });
  return (output.diagnostics ?? []).map((item) =>
    ts.flattenDiagnosticMessageText(item.messageText, '\n'),
  );
}

const code = (path: string, line: number, excerpt: string) => ({
  path,
  startLine: line,
  endLine: line,
  highlightLine: line,
  excerpt,
});
// Every string a project controls, made as awkward as possible.
const nasty = `O'Brien's "quote" \\ back\\slash */ end\r\nnext line\u2028sep \${x} \`tick\``;
const feature: Feature = {
  id: 'f',
  key: 'k',
  contentHash: 'h',
  title: `Save ${nasty}`,
  page: `/it's/[id]`.replace('[id]', 'x'),
  entry: code('app/page.tsx', 1, '<form>'),
  entryKind: 'form-action',
  steps: [
    {
      id: 's1',
      title: `You press “Save ${nasty}”`,
      stage: 'form',
      plain: '',
      code: code('app/page.tsx', 1, '<form>'),
      concepts: [],
      confidence: 'resolved',
      depth: 0,
    },
    {
      id: 's2',
      title: 'Sends the data to the server',
      stage: 'request',
      plain: '',
      code: code('app/page.tsx', 1, '<form>'),
      concepts: [],
      confidence: 'conventional',
      depth: 0,
    },
    {
      id: 's3',
      title: 'Sends you to /done',
      stage: 'screen',
      plain: '',
      code: code('app/a.ts', 2, "redirect('/done');"),
      concepts: [],
      confidence: 'conventional',
      depth: 1,
    },
  ],
  branches: [
    { id: 'b', stepId: 's2', condition: 'if (!session)', outcomes: [] },
  ],
  effects: [
    {
      kind: 'db-write',
      label: 'writes note',
      stepId: 's2',
      confidence: 'conventional',
    },
    {
      kind: 'redirect',
      label: "redirects to /done/${…}(a)+'",
      stepId: 's3',
      confidence: 'conventional',
    },
  ],
  rules: [
    {
      field: `na"me'\\`,
      kind: 'max-length',
      value: 3,
      source: 'z.string().max(3)',
      code: code('lib/s.ts', 1, 'z.string().max(3)'),
    },
  ],
  difficulty: 1,
  partial: false,
};
const plan = qaPlanFor(feature);
// The same flow with a plain button name, so every step after finding the button is generated too.
const clean = {
  ...feature,
  steps: [
    { ...feature.steps[0]!, title: 'You press “Save”' },
    ...feature.steps.slice(1),
  ],
};
const cleanPlan = qaPlanFor(clean);
const KINDS: QaCaseKind[] = [
  'reach',
  'happy-path',
  'empty',
  'wrong-format',
  'boundary',
  'too-long',
  'emoji-unicode',
  'double-submit',
  'duplicate',
  'signed-out',
];

describe('generated Playwright tests', () => {
  it('are valid TypeScript for every kind of case, whatever the project’s text contains', () => {
    expect(cleanPlan.trigger?.label).toBe('Save');
    for (const [flow, flowPlan] of [
      [feature, plan],
      [clean, cleanPlan],
    ] as const)
      for (const caseKind of KINDS) {
        for (const check of [
          undefined,
          {
            inputs: {
              [nasty]: nasty,
              'Long \\ one': 'xxxxxxxxxxxxxxxxxxxx… (5000 characters)',
            },
          },
        ]) {
          const source = playwrightTestFor({
            feature: flow,
            plan: flowPlan,
            caseKind,
            caseTitle: `Case ${nasty}`,
            expected: `It ${nasty}`,
            ...(check ? { check } : {}),
            appUrl: "http://localhost:3000/'x",
          });
          expect(syntaxErrors(source), `${caseKind}\n${source}`).toEqual([]);
          // One test per file, and the comment lines never break out into code.
          expect(source.match(/^test\(/gm), caseKind).toHaveLength(1);
          for (const line of source
            .split('\n')
            .filter((item) => item.trimStart().startsWith('//')))
            expect(line).not.toMatch(/[\r\u2028]/);
        }
      }
  });

  it('keeps the exact values, so the test types what CodeDNA typed', () => {
    const source = playwrightTestFor({
      feature: clean,
      plan: cleanPlan,
      caseKind: 'happy-path',
      caseTitle: 'x',
      expected: 'y',
      check: { inputs: { Note: nasty } },
    });
    const line = source.split('\n').find((item) => item.includes('.fill('))!;
    const literal = line.slice(
      line.indexOf('.fill(') + '.fill('.length,
      line.lastIndexOf(');'),
    );
    // Evaluate the generated string literal and compare it with the original.
    expect(new Function(`return ${literal};`)()).toBe(nasty);
  });

  it('writes one standalone file for all cases with phone settings and explicit setup cases', () => {
    const flow = { ...clean, title: clean.title + nasty };
    const cases = qaPlanFor(flow, { deep: true });
    const source = playwrightSpecFor({
      feature: flow,
      plan: cases,
      cases: cases.cases.map((testCase) => ({ testCase, ...(testCase.kind === 'signed-out' ? { fixme: 'Add a test account.' } : {}) })),
      appUrl: 'http://localhost:5173',
    });
    expect(syntaxErrors(source)).toEqual([]);
    expect(source.match(/from '@playwright\/test'/g)).toHaveLength(1);
    expect(source).toContain("= devices['iPhone 13']!;");
    expect(source).toContain('test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });');
    expect(source).toContain("test.fixme(true, 'Add a test account.');");
    expect(source).toContain("baseURL ?? 'http://localhost:5173'");
    expect(source).toContain('await openPage(page, start, false);');
    expect(source).not.toContain('from \'@codedna/');
  });
});
