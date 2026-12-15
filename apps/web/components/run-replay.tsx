'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon } from '@codedna/learn-ui';
import { isAiSuspicion, qaStatusOf, type QaStatus } from '@codedna/shared';
import { lineColors } from '@/lib/network';
import { buildReplay, reachedBy } from '@/lib/qa-replay';
import { cn } from '@/lib/utils';
import { FlowExplorer, type Shown } from './flow-explorer';
import { QaStepDetail } from './qa-step-detail';
import { QaTraceDownload } from './qa-trace-download';
import { useRepo } from './repo-shell';
import { LineBadge } from './transit-map';
import { ButtonLink, PageMessage, buttonClass, focus } from './ui';

const STATUS: Record<QaStatus, { label: string; mark: string; tone: string; dot: string }> = {
  passed: { label: 'Worked', mark: '✓', tone: 'text-success', dot: 'border-success bg-success text-on-accent' },
  failed: { label: 'Broke', mark: '✕', tone: 'text-danger', dot: 'border-danger bg-danger text-on-accent' },
  flaky: { label: 'Flaky', mark: '!', tone: 'text-warning', dot: 'border-warning bg-warning text-on-accent' },
  warning: { label: 'Needs a closer look', mark: '!', tone: 'text-warning', dot: 'border-warning bg-warning text-on-accent' },
  skipped: { label: 'Didn’t run: the run stopped before this', mark: '–', tone: 'text-muted', dot: 'border-line border-dashed bg-code text-muted' },
};
/** How long each step of the run stays on screen while playing. */
const STEP_MS = 2200;

/**
 * One test run, replayed on the flow's map: each step the browser really took, in order, with
 * the map lighting up as far as the run got and the fields it really sent travelling along the
 * arrows. Steps the run didn't tie to the code (opening a page, finding a button) are told but
 * not placed on the map. It stops where the run broke.
 */
export function RunReplay({ checkId }: { checkId: string }) {
  const { bundle, base, qa } = useRepo();
  const reports = bundle.source === 'local' ? `${base}/qa` : `${base}/qa/reports`;
  const replay = useMemo(() => buildReplay(bundle.features, qa.report, checkId), [bundle.features, qa.report, checkId]);
  const line = useMemo(() => (replay ? lineColors(bundle).get(replay.feature.id) : undefined), [bundle, replay]);
  const [position, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  /** A stop picked on the map to look at, until the run moves on. */
  const [inspect, setInspect] = useState<Shown>();
  const count = replay?.frames.length ?? 0;
  const frame = Math.min(position, Math.max(0, count - 1));
  const ended = frame >= count - 1;
  const broke = replay?.failedAt !== undefined && frame === replay.failedAt;

  useEffect(() => setInspect(undefined), [frame]);
  // Playing moves on by itself, and stops at the end or where the run broke.
  useEffect(() => {
    if (!playing || !replay) return;
    if (ended || frame === replay.failedAt) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setFrame((now) => now + 1), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, frame, ended, replay]);

  if (!replay)
    return (
      <PageMessage title="That test run isn’t here">
        <p>Runs come from the last test report. Run the tests again, or load a saved report.</p>
        <ButtonLink href={reports} className="mt-6">
          View QA reports
        </ButtonLink>
      </PageMessage>
    );

  const { check, trip, frames } = replay;
  const resultStatus = STATUS[qaStatusOf(check)];
  const current = frames[frame]!;
  // The map shows the step this frame matched, else the last one the run reached.
  const mapped = [...frames.slice(0, frame + 1)].reverse().find((item) => item.item !== undefined && item.run.status !== 'skipped');
  const stepOf = (id: string | undefined, item: number | undefined): Shown | undefined => {
    const holder = item !== undefined ? trip.items[item] : undefined;
    if (!holder) return undefined;
    return holder.type === 'gate' ? holder.step : (holder.steps.find((entry) => entry.id === id) ?? holder.steps[0]);
  };
  const first = trip.items[0];
  const fallback = first ? (first.type === 'gate' ? first.step : first.steps[0]) : undefined;
  const shown = inspect ?? stepOf(mapped?.stepId, mapped?.item) ?? fallback;
  const reached = reachedBy(replay, frame);
  const go = (to: number) => setFrame(Math.max(0, Math.min(count - 1, to)));
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('[aria-roledescription="flow map"]')) return;
    if (event.key === 'ArrowRight') go(frame + 1);
    else if (event.key === 'ArrowLeft') go(frame - 1);
    else if (event.key === ' ' && event.target === event.currentTarget) setPlaying((now) => !now && !ended);
    else return;
    event.preventDefault();
  };
  const status = STATUS[current.run.status];
  const code = stepOf(current.stepId, current.item);
  const http = current.run.http;
  const inputs = Object.entries(check.inputs ?? {});

  return (
    <div style={line ? ({ '--line': line.color } as CSSProperties) : undefined}>
      <ButtonLink href={reports} variant="quiet" icon="back" className="-ml-2 text-sm">
        Back to QA reports
      </ButtonLink>
      <header className="mb-5 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className={cn('flex items-center gap-2 text-[12.5px] font-bold', resultStatus.tone)}>
            <span className={cn('grid h-5 w-5 place-items-center rounded-full border-2 text-[11px] font-extrabold', resultStatus.dot)} aria-hidden="true">
              {resultStatus.mark}
            </span>
            {`Test run · ${isAiSuspicion(check) ? 'AI suspicion' : resultStatus.label}`}
            {qa.report ? <span className="font-medium text-muted">{`· ${new Date(qa.report.createdAt).toLocaleString()}`}</span> : null}
          </p>
          <h1 className="mt-1.5 flex items-center gap-3 text-3xl font-extrabold tracking-tight text-ink sm:text-[36px]">
            {line ? <LineBadge line={line} size="lg" /> : null}
            {check.title}
          </h1>
          {check.expected ? <p className="mt-2 max-w-3xl text-[15px] text-muted">{`What should happen: ${check.expected}`}</p> : null}
          {inputs.length ? (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              Typed in:
              {inputs.map(([name, value]) => (
                <span key={name} className="rounded border border-line bg-code px-1.5 py-0.5 font-mono text-[12px] text-ink">{`${name} = ${value === '' ? '(empty)' : value}`}</span>
              ))}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <QaTraceDownload trace={check.trace} />
          <ButtonLink href={`${base}/flow/${bundle.slugs[replay.feature.id]}`} variant="secondary" icon="branch">
            Explore the flow
          </ButtonLink>
        </div>
      </header>

      <section aria-label={`Test run: ${check.title}`} tabIndex={0} onKeyDown={onKey} className={cn('rounded-xl border border-line glass', focus)}>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4 border-b border-line p-4 sm:p-5">
          <div className="min-w-0 flex-1 basis-[420px]">
            <p className="flex flex-wrap items-center gap-2 text-[12.5px] font-bold text-muted">
              <span className="rounded bg-accent px-2 py-0.5 text-on-accent">{`Run step ${frame + 1} of ${count}`}</span>
              <span className={cn('inline-flex items-center gap-1.5', status.tone)}>
                <span className={cn('grid h-4 w-4 place-items-center rounded-full border-2 text-[9px] font-extrabold', status.dot)} aria-hidden="true">
                  {status.mark}
                </span>
                {status.label}
              </span>
              {code ? <span>{`${code.code.path}:${code.code.highlightLine}`}</span> : <span>Not tied to a line of code</span>}
            </p>
            <h2 className="mt-2 text-[24px] font-extrabold leading-tight text-ink sm:text-[28px]" aria-live="polite">
              {current.run.label}
            </h2>
            {code && code.title !== current.run.label ? <p className="mt-1 text-[15px] text-ink/80">{`In the code: ${code.title}`}</p> : null}
            {http ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                <span className="rounded border border-line bg-code px-2 py-0.5 font-mono text-ink">{`${http.method} ${http.url}`}</span>
                <span className={cn('font-bold', http.status === undefined || http.status >= 400 ? 'text-danger' : 'text-success')}>{http.status !== undefined ? `answered ${http.status}` : 'no answer'}</span>
                {http.durationMs !== undefined ? <span className="text-muted">{`in ${http.durationMs} ms`}</span> : null}
                {http.sent ? (
                  <span className="inline-flex flex-wrap items-center gap-1 text-muted">
                    {http.sent.length ? 'sent' : 'sent no fields'}
                    {http.sent.map((name) => (
                      <span key={name} className="rounded-full border border-success/40 bg-success-soft px-1.5 font-mono text-[11px] text-success">
                        {name}
                      </span>
                    ))}
                  </span>
                ) : null}
              </div>
            ) : null}
            <QaStepDetail step={current.run} className={cn('mt-3 max-w-3xl rounded-lg px-3 py-2 text-[14px]', broke ? current.run.status === 'flaky' ? 'border border-warning/50 bg-warning-soft text-warning' : 'border border-danger/50 bg-danger-soft text-danger' : 'bg-surface-2 text-ink/85')} />
            {broke ? (
              <p className={cn('mt-3 flex flex-wrap items-center gap-3 text-[13.5px] font-bold', status.tone)}>
                <Icon name="unknown" className="h-4 w-4" />
                {current.run.status === 'flaky' ? 'The first attempt stopped here. The retry passed.' : 'This is where the run broke.'}
                {current.run.status === 'failed' ? (
                  <Link href={`${base}/broken`} className={cn('text-accent underline-offset-4 hover:underline', focus)}>
                    What to fix →
                  </Link>
                ) : null}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button type="button" onClick={() => go(frame - 1)} disabled={frame === 0} className={cn(buttonClass('secondary'), 'disabled:opacity-40')}>
              <Icon name="back" className="h-4 w-4" />
              Back
            </button>
            {ended || broke ? (
              <button
                type="button"
                onClick={() => {
                  go(0);
                  setPlaying(true);
                }}
                className={buttonClass()}
              >
                <Icon name="play" className="h-4 w-4" />
                Replay the run
              </button>
            ) : (
              <button type="button" onClick={() => setPlaying((now) => !now)} className={buttonClass()}>
                <Icon name={playing ? 'pause' : 'play'} className="h-4 w-4" />
                {playing ? 'Pause' : 'Play the run'}
              </button>
            )}
            <button type="button" onClick={() => go(frame + 1)} disabled={ended} className={cn(buttonClass('secondary'), 'disabled:opacity-40')}>
              Next
              <Icon name="next" className="h-4 w-4" />
            </button>
          </div>
        </div>
        <ol aria-label="Steps of the run" className="flex gap-1 overflow-x-auto border-b border-line px-4 py-2.5 sm:px-5">
          {frames.map((item, index) => {
            const look = STATUS[item.run.status];
            return (
              <li key={index} className="flex items-center">
                {index ? <span className={cn('h-[3px] w-4 rounded-full', index <= frame ? 'bg-[rgb(var(--line))]' : 'bg-line')} aria-hidden="true" /> : null}
                <button
                  type="button"
                  onClick={() => go(index)}
                  aria-current={index === frame ? 'step' : undefined}
                  aria-label={`Run step ${index + 1}: ${item.run.label}, ${look.label.toLowerCase()}`}
                  className={cn('grid h-7 min-w-7 place-items-center rounded-full border-[3px] px-1 text-[11px] font-extrabold', index <= frame ? look.dot : 'border-line bg-code text-muted', index === frame && 'ring-[3px] ring-accent ring-offset-2 ring-offset-surface', focus)}
                >
                  {index <= frame ? look.mark : index + 1}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="p-4 sm:p-5">
          {shown ? <FlowExplorer feature={replay.feature} trip={trip} choices={replay.choices} shown={shown} base={base} onPick={setInspect} onChoose={() => undefined} walkButtons={false} reached={reached} /> : null}
        </div>
      </section>
    </div>
  );
}
