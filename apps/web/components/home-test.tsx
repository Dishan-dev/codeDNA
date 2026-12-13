'use client';
import { useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import { qaStatusOf } from '@codedna/shared';
import type { LiveQa } from '@/lib/qa-live';
import { cn } from '@/lib/utils';
import { ConfirmSend, useRunSettings } from './qa-run-panel';
import { useRepo } from './repo-shell';
import { ButtonLink, focus } from './ui';

const primary = cn('inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-accent px-5 text-[15px] font-medium text-on-accent shadow-glow transition-all hover:bg-white disabled:opacity-50', focus);
const secondary = cn('inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-line bg-surface-2 px-5 text-[15px] font-medium text-ink shadow-card hover:border-accent/60 disabled:opacity-50', focus);

/**
 * The two test buttons on Home. "Test my app" only looks (opens pages, follows links, sends
 * nothing). "Test it for real" fills in forms and presses buttons, so it asks once first. With
 * CodeDNA running on this computer they start right here; otherwise they open the Testing page,
 * which runs on GitHub or explains how to run it.
 */
export function HomeTest({ live }: { live: LiveQa }) {
  const { base, bundle } = useRepo();
  const settings = useRunSettings();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const url = 'url' in settings.target ? settings.target.url : undefined;
  const deployed = 'kind' in settings.target && settings.target.kind === 'deployed';
  const start = async (mode: 'look' | 'full') => {
    if (!url) return;
    setProblem(undefined);
    const error = await live.start({ url, mode, kind: 'flows' });
    if (error) setProblem(error);
  };
  const run = live.run;
  const titles = new Map(bundle.features.map((feature) => [feature.id, feature.title]));

  if (!live.available)
    return (
      <div className="mt-6">
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={`${base}/qa`} icon="play">
            Test my app
          </ButtonLink>
          <ButtonLink href={`${base}/qa`} variant="secondary" icon="check">
            Test it for real
          </ButtonLink>
          <ButtonLink href={`${base}/learn`} variant="quiet" icon="book" className="text-muted">
            Learn it step by step
          </ButtonLink>
        </div>
        <p className="mt-3 text-[13px] text-muted">“Test my app” only looks: it opens each page and sends nothing. “Test it for real” fills in forms with test data — use a test copy of your app.</p>
      </div>
    );

  return (
    <div className="mt-6">
      <label className="block max-w-md text-[12px] font-semibold uppercase tracking-wider text-muted">
        Your app’s address
        <input
          value={settings.url}
          onChange={(event) => settings.setUrl(event.target.value)}
          className={cn('mt-1.5 block h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[14px] normal-case tracking-normal text-ink', focus)}
          spellCheck={false}
          inputMode="url"
        />
      </label>
      {'problem' in settings.target ? <p className="mt-1.5 text-[13px] text-danger">{settings.target.problem}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {live.running ? (
          <button type="button" onClick={live.stop} className={secondary}>
            Stop
          </button>
        ) : (
          <>
            <button type="button" disabled={!url} onClick={() => void start('look')} className={primary}>
              <Icon name="play" className="h-4 w-4" /> Test my app
            </button>
            <button type="button" disabled={!url} onClick={() => setAsking(true)} className={secondary}>
              <Icon name="check" className="h-4 w-4" /> Test it for real
            </button>
          </>
        )}
        <ButtonLink href={`${base}/learn`} variant="quiet" icon="book" className="text-muted">
          Learn it step by step
        </ButtonLink>
      </div>
      <p className="mt-3 text-[13px] text-muted" role="status" aria-live="polite">
        {live.running && run
          ? `Testing${run.current?.featureId ? ` ${titles.get(run.current.featureId) ?? 'a flow'}` : ''}… ${run.checks.length} check${run.checks.length === 1 ? '' : 's'} done.`
          : run && run.state !== 'idle'
            ? run.state === 'failed'
              ? (run.error ?? 'The test couldn’t run.')
              : `Last test: ${run.checks.filter((check) => qaStatusOf(check) === 'failed').length} broke, ${run.checks.filter((check) => qaStatusOf(check) === 'flaky').length} flaky, ${run.checks.filter((check) => check.status === 'passed').length} worked.`
            : '“Test my app” only looks: it opens each page and sends nothing. “Test it for real” fills in forms with test data.'}
      </p>
      {problem ? (
        <p className="mt-2 text-[13px] text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      <ConfirmSend
        open={asking}
        url={url ?? settings.url}
        deployed={deployed}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void start('full');
        }}
      />
    </div>
  );
}
