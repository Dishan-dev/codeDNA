import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import type { QaCheck, QaStepKind, QaStepResult } from '@codedna/shared';
import { openSession, pause } from './browser.js';
import type { QaContext } from './types.js';

const failures: Record<QaStepKind, [reason: string, fixHint: string]> = {
  open: ['The page did not open cleanly.', 'Check that the route exists and renders without throwing.'],
  find: ['The expected control was unavailable.', 'Check the control’s label and when the page shows it.'],
  fill: ['The field could not be filled.', 'Check whether the field is editable and accepts the expected input.'],
  press: ['The control could not be pressed.', 'Check whether the control is enabled, visible, and clear of overlays.'],
  request: ['Nothing reached the server.', 'Check whether the handler sends the expected request.'],
  server: ['The server could not complete the request.', 'Check the route handler and its server logs.'],
  result: ['The flow did not finish as expected.', 'Check the handler and the screen or response it produces.'],
};

export function explainFailure(step: QaStepResult, caseKind?: QaCheck['caseKind']): QaStepResult {
  if (step.status !== 'failed' || step.reason) return step;
  let [reason, fixHint] = failures[step.kind];
  const detail = step.detail ?? '';
  if (/page crashed/i.test(detail)) {
    reason = 'The page threw an error during the check.';
    fixHint = 'Open the failing handler and check the browser error in Details.';
  } else if (step.http?.status && step.http.status >= 400) {
    reason = `The ${step.kind === 'open' ? 'page' : 'request'} returned HTTP ${step.http.status}.`;
  } else if (step.kind === 'result' && /accepted|worked without signing in/.test(detail)) {
    if (caseKind === 'signed-out') {
      reason = 'The action worked while signed out.';
      fixHint = 'Check that the server verifies sign-in before doing the work.';
    } else {
      reason = 'The app accepted input it should have refused.';
      fixHint = 'Check that the form or server validates the submitted fields.';
    }
  }
  return { ...step, reason, fixHint, ...(detail ? { evidence: [detail] } : {}) };
}

export interface BrowserAttempt {
  page: Page;
  number: 0 | 1;
  file: string;
  /** Stop recording before a test account is used. */
  beforeSignIn: () => Promise<void>;
  allowSignInSend: (allow: boolean) => void;
}

interface BrowserCheck {
  base: Pick<QaCheck, 'id' | 'title' | 'featureId' | 'journeyId' | 'page' | 'caseKind' | 'expected'>;
  file: string;
  run: (attempt: BrowserAttempt) => Promise<QaCheck>;
  browserOptions?: BrowserContextOptions;
  canRetry?: () => boolean;
  beforeRetry?: () => Promise<void>;
  ai?: boolean;
}

function failurePoint(check: QaCheck): string {
  const step = check.steps?.find((entry) => entry.status === 'failed');
  return step
    ? JSON.stringify([step.kind, step.nodeId, step.featureStepId, step.http?.status, step.reason ?? step.detail])
    : JSON.stringify([check.caseKind, check.detail]);
}

/** Keep the first attempt as evidence and use the retry only to confirm its outcome. */
export function retryResult(first: QaCheck, retry?: QaCheck): QaCheck {
  if (retry?.status === 'failed' && failurePoint(first) === failurePoint(retry)) return { ...first, retryStatus: 'failed' };
  const status = retry?.status === 'passed' ? 'flaky' : 'warning';
  const detail = status === 'flaky'
    ? 'This check failed once and then passed in a fresh browser session.'
    : retry?.status === 'failed'
      ? 'The retry failed differently. CodeDNA could not confirm the original failure.'
      : 'CodeDNA could not repeat this failure in a fresh browser session.';
  return {
    ...first,
    status,
    detail,
    ...(retry ? { retryStatus: retry.status } : {}),
    ...(first.steps ? { steps: first.steps.map((step) => step.status === 'failed' ? { ...step, status } : step) } : {}),
  };
}

/** Record one failing attempt and repeat a fixed failure in a fresh browser context. */
export async function browserCheck(browser: Browser, context: QaContext, check: BrowserCheck): Promise<QaCheck> {
  const started = Date.now();
  const folder = join(context.root, '.codedna', 'qa', context.runId);
  await mkdir(folder, { recursive: true });
  const source = check.ai ? 'ai' : 'confirmed';
  const attempt = async (number: 0 | 1): Promise<QaCheck> => {
    const file = number ? `${check.file}-retry` : check.file;
    const archive = join(folder, `${file}.zip`);
    let sending = false;
    let session: BrowserContext | undefined;
    let recording = false;
    let saved = false;
    let wroteArchive = false;
    let retain = false;
    const stopTracing = async (keep: boolean) => {
      if (!recording || !session) return true;
      recording = false;
      wroteArchive ||= keep;
      try {
        await session.tracing.stop(keep ? { path: archive } : undefined);
        saved = keep;
        return true;
      } catch {
        // A closed browser or a full disk should not replace the check's result.
        return false;
      }
    };
    try {
      session = await openSession(browser, context, check.browserOptions, () => sending);
      // Request headers can contain deployment credentials. Browser traces capture network activity.
      if (!number && !Object.keys(context.headers ?? {}).length && context.target !== 'deployed') {
        recording = await session.tracing.start({ screenshots: true, snapshots: true, sources: false }).then(() => true, () => false);
      }
      const page = await session.newPage();
      if (context.clock) await page.clock.setFixedTime(context.clock);
      const observed = await check.run({ page, number, file, beforeSignIn: async () => {
        if (!(await stopTracing(true))) throw new Error('CodeDNA could not safely stop recording before sign-in.');
      }, allowSignInSend: (allow) => { sending = allow; } });
      const keep = observed.status === 'failed' && !context.signal?.aborted;
      await stopTracing(keep);
      retain = keep && saved;
      const steps = observed.steps?.map((step) => {
        const explained = explainFailure(step, observed.caseKind);
        return check.ai && explained.status === 'failed' ? { ...explained, status: 'warning' as const } : explained;
      });
      return {
        ...observed,
        source,
        status: check.ai && observed.status === 'failed' ? 'warning' : observed.status,
        ...(steps ? { steps } : {}),
        ...(retain ? { trace: `${context.runId}/${file}.zip` } : {}),
      };
    } catch (error) {
      await stopTracing(false);
      return {
        ...check.base,
        source,
        status: context.signal?.aborted ? 'skipped' : 'warning',
        detail: context.signal?.aborted ? 'The run was stopped.' : 'CodeDNA could not complete this browser check.',
        ...(context.signal?.aborted ? {} : { evidence: [(error instanceof Error ? error.message : String(error)).split('\n')[0]!] }),
      };
    } finally {
      await session?.close().catch(() => undefined);
      if (wroteArchive && !retain) await rm(archive, { force: true }).catch(() => undefined);
    }
  };

  const first = await attempt(0);
  const finish = (result: QaCheck) => ({ ...result, durationMs: Date.now() - started });
  if (first.status !== 'failed') return finish(first);
  if (context.signal?.aborted || check.canRetry?.() === false) return finish(retryResult(first));
  await pause(context);
  if (context.signal?.aborted || check.canRetry?.() === false) return finish(retryResult(first));
  context.log(`  Retrying “${check.base.title}” in a fresh browser session…`);
  await check.beforeRetry?.();
  if (context.signal?.aborted || check.canRetry?.() === false) return finish(retryResult(first));
  const retry = await attempt(1);
  return finish(retryResult(first, context.signal?.aborted ? undefined : retry));
}
