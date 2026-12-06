'use client';
import { CONCEPT_TINT, Icon } from '@codedna/learn-ui';
import { LEVEL_LABEL, LIBRARY, type LibraryRepo } from '@/lib/library';
import { cn } from '@/lib/utils';
import { ImportProgress, useGithubImport } from './start-page';
import { Difficulty, focus } from './ui';

const NAMES: Record<string, string> = {
  component: 'Components',
  props: 'Props',
  state: 'State',
  'event-handler': 'Events',
  'conditional-rendering': 'Conditional rendering',
  'async-await': 'Async/await',
  'api-call': 'API calls',
  'server-action': 'Server actions',
  validation: 'Validation',
  authentication: 'Authentication',
  database: 'Database',
  navigation: 'Navigation',
};

function LibraryCard({ item }: { item: LibraryRepo }) {
  const { busy, message, stage, importRepo } = useGithubImport();
  const url = `https://github.com/${item.owner}/${item.repo}`;
  return (
    <li className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold text-ink">{item.title}</h3>
          <a href={url} target="_blank" rel="noreferrer" className={cn('mt-0.5 inline-flex items-center gap-1 font-mono text-[12.5px] text-muted hover:text-accent', focus)}>
            <Icon name="github" className="h-3.5 w-3.5" /> {`${item.owner}/${item.repo}`}
          </a>
        </div>
        <span className="shrink-0 text-right">
          <span className="block text-[12px] font-medium text-ink">{LEVEL_LABEL[item.level]}</span>
          <Difficulty level={item.level} />
        </span>
      </div>
      <p className="mt-3 text-[14px] leading-relaxed text-ink/85">{item.about}</p>
      <p className="mt-4 text-[12px] font-semibold uppercase tracking-wider text-muted">Learning path</p>
      <ol className="mt-1.5 space-y-1.5">
        {item.path.map((step, index) => (
          <li key={step.concept} className="flex items-start gap-2 text-[13.5px]">
            <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold tabular-nums text-muted">{index + 1}</span>
            <span className="min-w-0">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: CONCEPT_TINT[step.concept] }} aria-hidden="true" />
                {NAMES[step.concept]}
              </span>
              <span className="text-muted">{` — ${step.focus}`}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-auto pt-5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void importRepo(url)}
          className={cn('inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[15px] font-medium text-on-accent shadow-card hover:bg-accent/90 disabled:cursor-wait disabled:opacity-70', focus)}
        >
          {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent" aria-hidden="true" /> : <Icon name="book" className="h-4 w-4" />}
          {busy ? 'Importing…' : 'Learn this repo'}
        </button>
        {stage ? (
          <div className="mt-3">
            <ImportProgress stage={stage} failed={message?.kind === 'error'} />
          </div>
        ) : null}
        {message ? (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={cn('mt-2 text-[13px]', message.kind === 'error' ? 'text-danger' : 'text-muted')}>
            {message.text}
          </p>
        ) : null}
      </div>
    </li>
  );
}

/** Real open-source apps with a suggested learning path, easiest first. */
export function ExploreLibrary() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {[...LIBRARY].sort((a, b) => a.level - b.level).map((item) => (
        <LibraryCard key={`${item.owner}/${item.repo}`} item={item} />
      ))}
    </ul>
  );
}
