'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import { qaTotals, qaVerdict } from '@codedna/shared';
import { brokenReports, fixPrompt, type BrokenReport } from '@/lib/broken';
import { scanQuality } from '@/lib/quality';
import { cn } from '@/lib/utils';
import { AiWording } from './ai-wording';
import { Glossed } from './glossary';
import { QaTraceDownload } from './qa-trace-download';
import { useRepo } from './repo-shell';
import { ButtonLink, Card, PageHeader, focus } from './ui';

/** Where a screenshot can be seen: from CodeDNA on this computer, or from a GitHub run's download. */
export function useShotUrl() {
  const { bundle, qa } = useRepo();
  const local = qa.origin === 'local' || bundle.source === 'local';
  return (path: string | undefined) => (!path ? undefined : local ? `/api/local/qa-shot/${encodeURIComponent(bundle.id)}/${path}` : qa.shots?.[path]);
}

function CopyPrompt({ item, cause }: { item: BrokenReport; cause?: string | undefined }) {
  const { bundle } = useRepo();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fixPrompt(item, bundle.framework.id === 'next-app-router' ? 'Next.js' : 'JavaScript', cause));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button type="button" onClick={() => void copy()} className={cn('inline-flex h-9 items-center gap-2 rounded-full bg-accent px-4 text-[13.5px] font-medium text-on-accent shadow-glow hover:bg-white', focus)}>
      <Icon name={copied ? 'done' : 'code'} className="h-4 w-4" />
      {copied ? 'Copied' : 'Copy fix prompt'}
    </button>
  );
}

/** One broken step: what happened, what led to it, where in the code, and a prompt to fix it. */
export function BrokenCard({ item, onShow, showFlow }: { item: BrokenReport; onShow?: () => void; showFlow?: boolean }) {
  const { bundle, base, qa, ai } = useRepo();
  const shot = useShotUrl()(item.screenshot);
  const reportAt = qa.origin === 'local' ? qa.report?.createdAt : undefined;
  const [wording, setWording] = useState<{ reportAt: string; checkId: string; text: string }>();
  const cause = ai.wording.on && reportAt && wording?.reportAt === reportAt && wording.checkId === item.check.id ? wording.text : undefined;
  return (
    <article aria-label={`Broken: ${item.sentence}`} className="rounded-xl border border-danger/40 glass p-4 shadow-card sm:p-5">
      <p className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="inline-flex items-center gap-1.5 font-medium text-danger">
          <span className="h-2 w-2 rounded-full bg-danger shadow-[0_0_8px_1px_rgb(var(--color-danger)/0.7)]" aria-hidden="true" />
          Broken
        </span>
        <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-muted">{item.caseTitle}</span>
        {showFlow ? (
          <Link href={`${base}/flow/${bundle.slugs[item.feature.id]}`} className={cn('font-medium text-ink hover:underline', focus)}>
            {item.feature.title}
          </Link>
        ) : null}
      </p>
      <h3 className="mt-2 text-[17px] font-semibold leading-snug text-ink">{item.sentence}</h3>
      <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
        <div className="min-w-0 space-y-3 text-[13.5px]">
          {item.did.length ? (
            <div>
              <p className="font-medium text-muted">What the tester did</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-ink">
                {item.did.map((step, index) => (
                  <li key={`${index}-${step}`} className={cn(index === item.did.length - 1 && item.broken && 'text-danger')}>
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {item.broken?.detail ?? item.check.detail ? <p className="text-muted"><Glossed text={(item.broken?.detail ?? item.check.detail)!} /></p> : null}
          <dl className="space-y-1 font-mono text-[12px]">
            {item.http ? (
              <div className="flex gap-2">
                <dt className="text-muted">Request</dt>
                <dd className="text-ink">{item.http}</dd>
              </div>
            ) : null}
            {item.code ? (
              <div className="flex gap-2">
                <dt className="text-muted">Where</dt>
                <dd>
                  <Link href={`${base}/file/${item.code.path.split('/').map(encodeURIComponent).join('/')}`} className={cn('text-ink underline-offset-4 hover:underline', focus)}>
                    {`${item.code.path}:${item.code.highlightLine}`}
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
          {item.evidence.length ? (
            <details className="text-[12.5px]">
              <summary className={cn('cursor-pointer text-muted hover:text-ink', focus)}>What CodeDNA saw</summary>
              <pre className="mt-2 overflow-x-auto rounded-xl border border-line bg-code p-3 font-mono text-[12px] text-ink">{item.evidence.join('\n')}</pre>
            </details>
          ) : null}
        </div>
        {shot ? (
          <a href={shot} target="_blank" rel="noreferrer" className={cn('block overflow-hidden rounded-xl border border-line', focus)}>
            <img src={shot} alt={`Screenshot when it broke: ${item.sentence}`} className="w-full" />
          </a>
        ) : null}
      </div>
      {item.known ? (
        <div className="mt-3 rounded-xl border border-line bg-surface-2/50 p-4">
          <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">Likely cause</p>
          <p className="mt-1 text-[15px] leading-relaxed text-ink"><Glossed text={item.known.cause} /></p>
          <p className="mt-2 text-[14px] leading-relaxed text-ink/85">
            <span className="font-semibold text-ink">Usual fix: </span>
            <Glossed text={item.known.fix} />
          </p>
          <p className="mt-2 text-[12px] text-muted">A common pattern CodeDNA recognised in the errors, not a certainty: check it against the line of code above.</p>
        </div>
      ) : null}
      {reportAt ? (
        <div className="mt-3">
          <AiWording ask={{ kind: 'broken-cause', checkId: item.check.id, reportAt }} label="What the test saw" onResult={(result) => {
            setWording(result && result.source !== 'template' ? { reportAt, checkId: item.check.id, text: result.text } : undefined);
          }} />
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <CopyPrompt item={item} cause={cause} />
        <QaTraceDownload trace={item.check.trace} />
        {onShow && item.stepId ? (
          <button type="button" onClick={onShow} className={cn('inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface-2 px-4 text-[13.5px] font-medium text-ink hover:border-accent/60', focus)}>
            <Icon name="code" className="h-4 w-4" /> Show the code
          </button>
        ) : null}
      </div>
    </article>
  );
}

/** The broken list from Home: every broken step in the app, worst first. */
export function BrokenPage() {
  const { bundle, base, qa } = useRepo();
  const reports = useMemo(() => brokenReports(qa.report, bundle.features), [qa.report, bundle.features]);
  const findings = useMemo(() => scanQuality(bundle).findings.length, [bundle]);
  // A run where every check was skipped tested nothing: never call it a clean result.
  const verdict = qa.report ? qaVerdict(qaTotals(qa.report)) : undefined;
  const empty =
    verdict === 'nothing-ran'
      ? { title: 'Nothing was actually checked', text: 'Every check in the last test was skipped, so it says nothing about whether the app works. The reasons are on the Testing page.' }
      : verdict === 'warning'
        ? { title: 'Some checks need a closer look', text: 'Open Testing to see the flaky checks and warnings from this run.' }
        : verdict === 'failed'
          ? { title: 'The run reported a failure', text: 'Open Testing to see failures that could not be tied to a traced flow.' }
          : verdict === 'passed'
            ? { title: 'The checks that ran passed', text: 'Open Testing to see the results for each check.' }
            : { title: 'Not tested yet', text: 'Run a test, and any step that breaks shows up here with the file and line to look at.' };
  return (
    <>
      <ButtonLink href={base} variant="quiet" icon="back" className="-ml-2 text-sm text-muted">
        All flows
      </ButtonLink>
      <div className="mt-3">
        <PageHeader title="What to fix">Every step that broke in the last test, in plain words, with the file and line to look at. Copy a fix prompt into Cursor, Claude or Copilot to start.</PageHeader>
      </div>
      {reports.length ? (
        <div className="mt-8 space-y-4">
          {reports.map((item) => (
            <BrokenCard key={item.id} item={item} showFlow />
          ))}
        </div>
      ) : (
        <Card className="mt-8 max-w-2xl">
          <h2 className="text-lg font-semibold text-ink">{empty.title}</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-muted">{empty.text}</p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <ButtonLink href={`${base}/qa`} icon="check">
              {verdict && verdict !== 'nothing-ran' ? 'Test again' : 'Test your app'}
            </ButtonLink>
            {findings ? (
              <ButtonLink href={`${base}/quality`} variant="secondary">
                {`See ${findings} thing${findings === 1 ? '' : 's'} to check in the code`}
              </ButtonLink>
            ) : null}
          </div>
        </Card>
      )}
    </>
  );
}
