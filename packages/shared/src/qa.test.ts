import { describe, expect, it } from 'vitest';
import { isAiSuspicion, normalizeQaCheck, qaTotals, qaVerdict, validateQaReport, worstStatus, type QaCheck, type QaReport } from './qa.js';

const report: QaReport = {
  version: 1,
  repoId: 'local-shop',
  repoName: 'shop',
  createdAt: '2026-11-07T00:00:00Z',
  tool: { name: 'codedna', version: '0.0.0' },
  suites: [
    {
      runner: 'tests',
      title: 'Your tests',
      status: 'failed',
      startedAt: '2026-11-07T00:00:00Z',
      durationMs: 10,
      checks: [
        { id: 'a', title: 'A', status: 'passed' },
        { id: 'b', title: 'B', status: 'failed' },
      ],
    },
    { runner: 'walk', title: 'Walk', status: 'warning', startedAt: '2026-11-07T00:00:00Z', durationMs: 10, checks: [{ id: 'c', title: 'C', status: 'warning' }] },
  ],
};

describe('QA reports', () => {
  it('counts checks across suites', () => {
    expect(qaTotals(report)).toEqual({ passed: 1, failed: 1, flaky: 0, warning: 1, skipped: 0, total: 3 });
  });

  it('takes the worst status', () => {
    expect(worstStatus(['passed', 'warning', 'failed'])).toBe('failed');
    expect(worstStatus(['warning', 'flaky'])).toBe('flaky');
    expect(worstStatus(['flaky', 'failed'])).toBe('failed');
    expect(worstStatus(['passed', 'skipped'])).toBe('passed');
    expect(worstStatus(['skipped'])).toBe('skipped');
    expect(worstStatus([])).toBe('skipped');
  });

  it('warns on flaky checks and on AI findings in both new and older reports', () => {
    const suite = report.suites[0]!;
    const flaky = { id: 'retry', title: 'Retry', status: 'flaky', retryStatus: 'passed', source: 'confirmed' } as const;
    const suspicion = { id: 'ai', title: 'AI', status: 'failed', source: 'ai' } as const;
    const legacy = { id: 'old', title: 'Old', status: 'failed' } as const;
    const mixed: QaReport = { ...report, suites: [{ ...suite, status: 'flaky', checks: [flaky, suspicion] }, { ...suite, runner: 'explore', checks: [legacy] }] };
    expect(isAiSuspicion(suspicion)).toBe(true);
    expect(qaTotals(mixed)).toEqual({ passed: 0, failed: 0, flaky: 1, warning: 2, skipped: 0, total: 3 });
    expect(qaVerdict(qaTotals(mixed))).toBe('warning');
    expect(validateQaReport(mixed)).toMatchObject({ report: { suites: [
      { status: 'flaky', checks: [flaky, { ...suspicion, status: 'warning' }] },
      { status: 'warning', checks: [{ ...legacy, status: 'warning', source: 'ai' }] },
    ] } });
  });

  it('keeps AI-only steps advisory and preserves an independently confirmed failure', () => {
    const confirmed = { kind: 'server', label: 'Server answers', status: 'failed' } as const;
    const ai = { kind: 'result', label: 'Check the result', status: 'failed', decidedBy: 'ai' } as const;
    const check: QaCheck = { id: 'mixed', title: 'Save', status: 'failed', steps: [ai] };
    expect(normalizeQaCheck(check)).toMatchObject({ source: 'ai', status: 'warning', steps: [{ status: 'warning' }] });
    expect(normalizeQaCheck({ ...check, steps: [confirmed, ai] })).toMatchObject({ source: 'confirmed', status: 'failed', steps: [{ status: 'failed' }, { status: 'warning' }] });
  });

  it('accepts a good report and explains a bad one', () => {
    expect(validateQaReport(JSON.parse(JSON.stringify(report)))).toMatchObject({ report: { repoId: report.repoId, suites: [
      { status: 'failed', checks: [{ source: 'confirmed' }, { source: 'confirmed' }] }, { status: 'warning' },
    ] } });
    expect(validateQaReport(null)).toEqual({ problem: 'This isn’t a CodeDNA QA report.' });
    expect(validateQaReport({ ...report, version: 2 })).toEqual({ problem: 'This report is from a different CodeDNA version (2).' });
    expect(validateQaReport({ ...report, suites: [{ ...report.suites[0], status: 'great' }] })).toEqual({ problem: 'This QA report has a damaged section.' });
    expect(validateQaReport({ ...report, suites: [{ ...report.suites[0], checks: [{ id: 1 }] }] })).toEqual({ problem: 'This QA report has a damaged check.' });
  });
});

describe('QA targets', () => {
  it('tells the learner’s own machine from a deployed site, and refuses unsafe addresses', async () => {
    const { qaDeployedTargetOf, qaTargetOf, ownerFileAllows, qaWorkflowYaml } = await import('./index.js');
    expect(qaTargetOf('http://localhost:3000/')).toEqual({ kind: 'local', url: 'http://localhost:3000', origin: 'http://localhost:3000' });
    expect(qaTargetOf('https://my-app.vercel.app/shop/')).toEqual({ kind: 'deployed', url: 'https://my-app.vercel.app/shop', origin: 'https://my-app.vercel.app' });
    expect(qaTargetOf('http://192.168.1.20:8080')).toMatchObject({ kind: 'deployed' });
    expect(qaTargetOf('http://example.com')).toEqual({ problem: 'A site on the internet must use https.' });
    expect(qaTargetOf('http://localhost.evil.com')).toHaveProperty('problem');
    expect(qaTargetOf('https://user:pw@example.com')).toHaveProperty('problem');
    expect(qaTargetOf('file:///etc/passwd')).toHaveProperty('problem');
    expect(qaTargetOf('not a url')).toHaveProperty('problem');
    expect(qaDeployedTargetOf('https://my-app.vercel.app/shop/')).toEqual(qaTargetOf('https://my-app.vercel.app/shop/'));
    for (const url of ['', 'http://localhost:3000', 'https://localhost.', 'https://127.0.0.2', 'https://192.168.0.20', 'http://example.com']) {
      expect(qaDeployedTargetOf(url)).toHaveProperty('problem');
    }
    expect(ownerFileAllows('# hello\n  CodeDNA: allow-testing  \n')).toBe(true);
    expect(ownerFileAllows('codedna: allow-testing-please')).toBe(false);
    const workflow = qaWorkflowYaml();
    expect(workflow).toContain('repository: Dishan-dev/codeDNA');
    expect(workflow).toContain('playwright-core install --with-deps chromium');
    expect(workflow).toContain('--only journeys,flows');
    expect(workflow).toContain("github.event_name != 'workflow_dispatch' && vars.CODEDNA_QA_INTERACT == 'true'");
    // The artifact holds the report and screenshots only, never the rest of .codedna (a saved test account).
    expect(workflow).toContain('app/.codedna/qa-report.json');
    expect(workflow).toContain('app/.codedna/qa/**/*.jpg');
    expect(workflow).not.toMatch(/path: app\/.codedna\s*$/m);
  });
});
