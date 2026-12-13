import { knownCause, qaPlanFor, qaStatusOf, type CodeRef, type Feature, type KnownCause, type QaCheck, type QaReport, type QaStepResult } from '@codedna/shared';

/**
 * Broken reports: each failed test, in plain words. What the person did, what happened, the stop
 * and line in the code, and a ready-made prompt to paste into an AI tool. Sentences come from
 * templates (never generated), picked from what the test saw.
 */

export interface BrokenReport {
  id: string;
  feature: Feature;
  check: QaCheck;
  /** "Sent empty", "Pressed twice"… from the flow's test plan. */
  caseTitle: string;
  /** One plain sentence: "When you press “Place order”, the server crashes." */
  sentence: string;
  /** What the person (the tester) did, up to the step that broke. */
  did: string[];
  /** The step that broke, when the test knows it. */
  broken?: QaStepResult;
  /** The traced step it matches, so the trip can point at the stop and line. */
  stepId?: string;
  code?: CodeRef;
  /** "POST /checkout → 500". */
  http?: string;
  /** Raw lines for whoever fixes it. */
  evidence: string[];
  screenshot?: string;
  /** The likely cause and fix, when the failure matches a common pattern (no AI). */
  known?: KnownCause;
}

/** “Place order” from `Press “Place order”`, else the flow's own name. */
function buttonOf(check: QaCheck, feature: Feature): string {
  for (const step of check.steps ?? []) {
    const quoted = /“([^”]+)”/.exec(step.label)?.[1];
    if (step.kind === 'press' && quoted) return quoted;
  }
  return feature.title;
}

const statusOf = (check: QaCheck, broken?: QaStepResult): number | undefined => {
  const http = broken?.http ?? [...(check.steps ?? [])].reverse().find((step) => step.http?.status)?.http;
  if (http?.status) return http.status;
  for (const line of check.evidence ?? []) {
    const status = /^(\d{3})\s+[A-Z]+\s/.exec(line)?.[1];
    if (status) return Number(status);
  }
  return undefined;
};

/** The sentence for a failure: crashes and refusals first, then what the case was about. */
export function brokenSentence(check: QaCheck, feature: Feature, broken?: QaStepResult): string {
  const button = buttonOf(check, feature);
  const status = statusOf(check, broken);
  const noAnswer = broken?.http?.error ?? (check.steps ?? []).find((step) => step.http?.error)?.http?.error;
  if (status && status >= 500) return `When you press “${button}”, the server crashes (it answered ${status}).`;
  if (noAnswer) return `When you press “${button}”, the server doesn’t answer.`;
  if (broken?.kind === 'open') return `The page for “${feature.title}” doesn’t open.`;
  if (broken?.kind === 'find') return `The tester couldn’t find “${button}” on the page.`;
  if (status === 401 || status === 403) return `When you press “${button}”, the server says you’re not allowed (${status}).`;
  if (status && status >= 400 && check.caseKind === 'happy-path') return `When you press “${button}” with good details, the server refuses it (${status}).`;
  switch (check.caseKind) {
    case 'happy-path':
      return `Filled in properly, “${feature.title}” doesn’t work.`;
    case 'empty':
      return `“${feature.title}” accepts an empty form, but the code says it should refuse it.`;
    case 'wrong-format':
      return `“${feature.title}” accepts details in the wrong format.`;
    case 'boundary':
      return `“${feature.title}” accepts values just past the limits the code sets.`;
    case 'too-long':
      return `Very long text breaks “${feature.title}”.`;
    case 'emoji-unicode':
      return `Emoji or accented letters break “${feature.title}”.`;
    case 'double-submit':
      return `Pressing “${button}” twice does it twice.`;
    case 'duplicate':
      return `Sending the same details again is accepted when it should be refused.`;
    case 'signed-out':
      return `Someone who isn’t signed in can use “${feature.title}”.`;
    default:
      break;
  }
  if ((check.evidence ?? []).some((line) => /console|error/i.test(line))) return 'The page shows an error in the browser.';
  return check.detail ?? `“${feature.title}” broke.`;
}

/** Every failed flow check in a report, as a broken report. Worst (crashes) first. */
export function brokenReports(report: Pick<QaReport, 'suites'> | undefined, features: readonly Feature[]): BrokenReport[] {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const reports: BrokenReport[] = [];
  for (const suite of report?.suites ?? []) {
    if (suite.runner !== 'flows' && suite.runner !== 'walk' && suite.runner !== 'explore') continue;
    for (const check of suite.checks) {
      if (qaStatusOf(check, suite.runner) !== 'failed' || !check.featureId) continue;
      const feature = byId.get(check.featureId);
      if (!feature) continue;
      const steps = check.steps ?? [];
      const at = steps.findIndex((step) => step.status === 'failed');
      const broken = at >= 0 ? steps[at] : undefined;
      const traced = [...steps.slice(0, at >= 0 ? at + 1 : steps.length)].reverse().find((step) => step.featureStepId)?.featureStepId;
      const step = traced ? feature.steps.find((item) => item.id === traced) : undefined;
      const http = broken?.http ?? [...steps].reverse().find((item) => item.http)?.http;
      const caseTitle = check.caseKind ? (qaPlanFor(feature).cases.find((item) => item.kind === check.caseKind)?.title ?? check.title) : check.title;
      const inputs = Object.entries(check.inputs ?? {}).map(([name, value]) => `${name}: ${value === '' ? '(empty)' : `“${value.length > 40 ? `${value.slice(0, 40)}…` : value}”`}`);
      const did = steps.slice(0, at >= 0 ? at + 1 : steps.length).map((item) => (item.kind === 'fill' && inputs.length ? `${item.label} (${inputs.join(', ')})` : item.label));
      reports.push({
        id: check.id,
        feature,
        check,
        caseTitle,
        sentence: brokenSentence(check, feature, broken),
        did,
        ...(broken ? { broken } : {}),
        ...(step ? { stepId: step.id, code: step.code } : {}),
        ...(http ? { http: `${http.method} ${http.url.replace(/^https?:\/\/[^/]+/, '')}${http.status ? ` → ${http.status}` : http.error ? ` → ${http.error}` : ''}${http.sent?.length ? ` (sent: ${http.sent.join(', ')})` : ''}` } : {}),
        evidence: check.evidence ?? [],
        ...((() => {
          const known = knownCause(check);
          return known ? { known } : {};
        })()),
        ...((broken?.screenshot ?? check.screenshot) ? { screenshot: (broken?.screenshot ?? check.screenshot)! } : {}),
      });
    }
  }
  const rank = (item: BrokenReport) => (/crashes|doesn’t answer|doesn’t open/.test(item.sentence) ? 0 : 1);
  return reports.sort((a, b) => rank(a) - rank(b));
}

/**
 * A message for Cursor, Claude or Copilot: the flow, what led to the failure, the error, the HTTP
 * status and the code, ending with the ask. Plain Markdown, so it works in any of them.
 */
export function fixPrompt(item: BrokenReport, framework = 'Next.js', cause?: string): string {
  const lines = [`The “${item.feature.title}” flow in my ${framework} app is broken.`, '', `What goes wrong: ${item.sentence}`];
  if (item.did.length) lines.push('', 'Steps that lead to it:', ...item.did.map((step, index) => `${index + 1}. ${step}`));
  const seen = [item.broken?.detail, item.check.detail].filter((text, index, all): text is string => !!text && all.indexOf(text) === index);
  if (seen.length) lines.push('', `What the test saw: ${seen.join(' ')}`);
  if (item.http) lines.push(`HTTP: ${item.http}`);
  if (item.evidence.length) lines.push('', 'Errors:', '```', ...item.evidence.slice(0, 8), '```');
  if (item.code) {
    const language = /\.tsx?$/.test(item.code.path) ? 'ts' : 'js';
    lines.push('', `Where: ${item.code.path}, line ${item.code.highlightLine}`);
    if (item.code.excerpt) lines.push('', `\`\`\`${language}`, item.code.excerpt, '```');
  }
  if (item.known) lines.push('', `Likely cause (a common pattern CodeDNA recognised): ${item.known.cause}`, `Usual fix: ${item.known.fix}`);
  // A first guess from CodeDNA's AI wording, built only from the facts above: marked as a guess.
  if (cause) lines.push('', `A first guess at the cause (AI, from the facts above): ${cause.replace(/\s*\n+\s*/g, ' ')}`);
  lines.push('', 'Explain the cause and suggest a fix.');
  return lines.join('\n');
}
