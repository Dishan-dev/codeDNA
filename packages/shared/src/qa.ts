import type { StableId } from './index.js';

/**
 * A QA report: what `codedna qa` checked on the learner's own machine, and what happened.
 *
 * It is the one format every checker writes and every screen reads. A new checker (an AI
 * reviewer, a CI import, a load test) adds a suite with its own `runner` id; nothing else changes.
 * Reports are plain JSON so they can be saved, shared and loaded into the Quality page.
 */
export const QA_REPORT_VERSION = 1 as const;

/** The relative archive names produced by the browser runner. */
export function qaTracePath(value: unknown): string | undefined {
  return typeof value === 'string' && /^run-\d{8}-\d{6}\/[a-z0-9-]+\.zip$/.test(value) ? value : undefined;
}

export type QaStatus = 'passed' | 'failed' | 'flaky' | 'warning' | 'skipped';
export type QaSource = 'confirmed' | 'ai';

/** The kinds of test case a flow is put through. */
export type QaCaseKind =
  | 'reach' | 'happy-path' | 'empty' | 'too-long' | 'emoji-unicode' | 'wrong-format' | 'boundary'
  | 'double-submit' | 'duplicate' | 'signed-out' | 'explore'
  | 'mobile-reach' | 'mobile-happy-path' | 'server-error' | 'server-timeout' | 'offline'
  | 'refresh-midway' | 'back-after-submit' | 'deep-link' | 'whitespace-only' | 'negative-zero-decimal';

/** One step of a flow as the browser did it, in the order a person would. */
export type QaStepKind = 'open' | 'find' | 'fill' | 'press' | 'request' | 'server' | 'result';

/** Who decided a step: the fixed plan from the code, or the optional AI explorer. */
export type QaDecider = 'plan' | 'ai';

export interface QaStepResult {
  kind: QaStepKind;
  /** e.g. "Open /checkout", "Press “Place order”", "Server answered". */
  label: string;
  /** `skipped` means the flow stopped before this step. */
  status: QaStatus;
  detail?: string;
  /** What the person saw and where to look for the cause. */
  reason?: string;
  fixHint?: string;
  /** Original diagnostic lines, for the expandable evidence. */
  evidence?: string[];
  /** The traced step in the code this matches, so a failure points at the code. */
  featureStepId?: StableId;
  /** For journeys: the point on the journey map, e.g. `2.request`. */
  nodeId?: string;
  /** The HTTP request seen at this point: what was asked, what came back and how long it took. */
  http?: QaHttp;
  /** A screenshot taken at this point, relative to `.codedna/qa/`. */
  screenshot?: string;
  /** Set to `ai` when the AI explorer chose this step; its reason is in `detail`. */
  decidedBy?: QaDecider;
}

export interface QaHttp {
  method: string;
  url: string;
  /** Absent when no answer came back. */
  status?: number;
  durationMs?: number;
  /** Why there was no answer, e.g. "net::ERR_CONNECTION_REFUSED". */
  error?: string;
  /** The field names the request carried, recorded during the test (never their values). */
  sent?: string[];
}

export interface QaCheck {
  /** Stable within a report, e.g. `walk:feature-abc:loads`. */
  id: string;
  title: string;
  status: QaStatus;
  /** Older reports predate this field. */
  source?: QaSource;
  /** What happened in the one fresh session after a failure. */
  retryStatus?: QaStatus;
  /** For flow checks: which case this was. */
  caseKind?: QaCaseKind;
  /** For flow checks: each step, so the one that failed is easy to see. */
  steps?: QaStepResult[];
  /** What the code says should happen, in plain words. */
  expected?: string;
  /** What was typed, field by field. Never real personal data. */
  inputs?: Record<string, string>;
  /** A screenshot after the last step, relative to the project's `.codedna/qa/` folder. */
  screenshot?: string;
  /** Playwright archive of the failing attempt, relative to `.codedna/qa/`. */
  trace?: string;
  /** The traced feature this check is about, when there is one. */
  featureId?: StableId;
  /** For journey checks: which journey. */
  journeyId?: string;
  /** The page it ran on, e.g. "/orders". */
  page?: string;
  /** One or two plain sentences: what was seen. */
  detail?: string;
  /** Raw lines for whoever fixes it: console errors, failed requests, test output. Short. */
  evidence?: string[];
  durationMs?: number;
}

export interface QaSuite {
  /** Which checker wrote it, e.g. "tests" or "walk". */
  runner: string;
  title: string;
  status: QaStatus;
  /** Why a whole suite was skipped or what it ran, e.g. "pnpm test". */
  note?: string;
  checks: QaCheck[];
  startedAt: string;
  durationMs: number;
}

export interface QaReport {
  version: typeof QA_REPORT_VERSION;
  /** The CodeDNA repo id the report belongs to, e.g. `local-my-app`. */
  repoId: string;
  repoName: string;
  /** The app address the browser checks used: a local address or a deployed site. */
  appUrl?: string;
  /** `look`: pages opened and links followed, nothing sent. `full`: forms filled with test data. */
  mode?: 'look' | 'full';
  /** Additional mobile, resilience, and accessibility checks were enabled. */
  deep?: boolean;
  /** Names the run's folder of screenshots, `.codedna/qa/<runId>/`. */
  runId?: string;
  /** Inputs and the browser's Date were fixed using these values. */
  runSeed?: number;
  clock?: string;
  createdAt: string;
  tool: { name: 'codedna'; version: string };
  suites: QaSuite[];
}

export interface QaTotals {
  passed: number;
  failed: number;
  flaky: number;
  warning: number;
  skipped: number;
  total: number;
}

type ResultStatus = Pick<QaCheck, 'source' | 'status' | 'caseKind' | 'steps'> & Pick<QaStepResult, 'decidedBy'>;

const adverse = (status: QaStatus) => status === 'failed' || status === 'warning' || status === 'flaky';

function qaSourceOf(check: ResultStatus, runner?: string): QaSource {
  if (check.source === 'ai' || runner === 'explore' || check.caseKind === 'explore' || check.decidedBy === 'ai') return 'ai';
  if (adverse(check.status)) {
    const findings = check.steps?.filter((step) => adverse(step.status));
    if (findings?.length && findings.every((step) => step.decidedBy === 'ai')) return 'ai';
  }
  return 'confirmed';
}

export function isAiSuspicion(check: ResultStatus, runner?: string): boolean {
  return adverse(check.status) && qaSourceOf(check, runner) === 'ai';
}

/** AI findings are advisory, including when loading older explorer reports. */
export function qaStatusOf(check: ResultStatus, runner?: string): QaStatus {
  return isAiSuspicion(check, runner) ? 'warning' : check.status;
}

export function normalizeQaCheck(check: QaCheck, runner?: string): QaCheck {
  const source = qaSourceOf(check, runner);
  const status = qaStatusOf(check, runner);
  const steps = check.steps?.map((step) => {
    const stepStatus = qaStatusOf({ ...step, source }, runner);
    return step.status === stepStatus ? step : { ...step, status: stepStatus };
  });
  return { ...check, source, status, ...(steps ? { steps } : {}) };
}

export function normalizeQaSuite(suite: QaSuite): QaSuite {
  const checks = suite.checks.map((check) => normalizeQaCheck(check, suite.runner));
  const status = checks.length ? worstStatus(checks.map((check) => check.status)) : qaStatusOf(suite, suite.runner);
  return { ...suite, checks, status };
}

export function qaCheckSummary(check: QaCheck): string | undefined {
  return check.status === 'failed' ? check.steps?.find((step) => step.status === 'failed' && step.reason)?.reason ?? check.detail : check.detail;
}

/** Counts across every suite. */
export function qaTotals(report: Pick<QaReport, 'suites'>): QaTotals {
  const totals: QaTotals = { passed: 0, failed: 0, flaky: 0, warning: 0, skipped: 0, total: 0 };
  for (const suite of report.suites)
    for (const check of suite.checks) {
      totals[qaStatusOf(check, suite.runner)]++;
      totals.total++;
    }
  return totals;
}

/**
 * What a whole run comes to. `nothing-ran` means no check passed, failed or needed a look: every
 * check was skipped (or there were none), so the run proves nothing and must never read as a pass.
 */
export type QaVerdict = 'failed' | 'warning' | 'passed' | 'nothing-ran';
export function qaVerdict(totals: QaTotals): QaVerdict {
  if (totals.failed) return 'failed';
  if (totals.flaky || totals.warning) return 'warning';
  if (totals.passed) return 'passed';
  return 'nothing-ran';
}

/** Confirmed failures come first, followed by flaky checks, warnings, and passes. */
export function worstStatus(statuses: readonly QaStatus[]): QaStatus {
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('flaky')) return 'flaky';
  if (statuses.includes('warning')) return 'warning';
  if (statuses.includes('passed')) return 'passed';
  return 'skipped';
}

/** Check that unknown JSON is a report this version can read; returns a reason when it isn't. */
export function validateQaReport(value: unknown): { report: QaReport } | { problem: string } {
  if (!value || typeof value !== 'object') return { problem: 'This isn’t a CodeDNA QA report.' };
  const report = value as Partial<QaReport>;
  if (report.version !== QA_REPORT_VERSION) return { problem: report.version ? `This report is from a different CodeDNA version (${String(report.version)}).` : 'This isn’t a CodeDNA QA report.' };
  if (typeof report.repoId !== 'string' || !Array.isArray(report.suites)) return { problem: 'This QA report is incomplete.' };
  const statuses = new Set<QaStatus>(['passed', 'failed', 'flaky', 'warning', 'skipped']);
  for (const suite of report.suites) {
    if (!suite || typeof suite.runner !== 'string' || !Array.isArray(suite.checks) || !statuses.has(suite.status)) return { problem: 'This QA report has a damaged section.' };
    for (const check of suite.checks) {
      if (!check || typeof check.id !== 'string' || typeof check.title !== 'string' || !statuses.has(check.status)) return { problem: 'This QA report has a damaged check.' };
      if (check.steps !== undefined && (!Array.isArray(check.steps) || check.steps.some((step) => !step || typeof step.label !== 'string' || !statuses.has(step.status)))) return { problem: 'This QA report has a damaged step.' };
    }
  }
  return { report: { ...report as QaReport, suites: report.suites.map(normalizeQaSuite) } };
}
