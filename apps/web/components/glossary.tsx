'use client';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { GLOSSARY, glossaryMatches, type GlossaryEntry } from '@codedna/shared';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { Card, PageHeader, focus } from './ui';

/**
 * A developer word with its plain meaning: dotted underline, and the meaning shows on hover or
 * keyboard focus. A real button, so screen readers and keyboards reach it; the meaning is its
 * description. Not for text that is already inside a link or button.
 */
export function Term({ entry, children }: { entry: GlossaryEntry; children: ReactNode }) {
  const id = useId();
  // The meaning is only in the page while it shows, so the sentence around it reads (and copies) cleanly.
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
        className={cn('cursor-help rounded-sm underline decoration-muted decoration-dotted underline-offset-[3px] hover:decoration-ink', focus)}
      >
        {children}
      </button>
      {open ? (
        <span id={id} role="tooltip" className="absolute left-0 top-full z-50 mt-1.5 w-[min(18rem,80vw)] rounded-xl border border-line bg-surface-2 p-3 text-left text-[13px] font-normal not-italic leading-relaxed text-ink shadow-lift">
          <span className="block font-semibold capitalize">{entry.term}</span>
          <span className="mt-0.5 block text-muted">{entry.plain}</span>
        </span>
      ) : null}
    </span>
  );
}

/** Plain text with its glossary words marked, each only the first time, a few per text at most. */
export function Glossed({ text, limit = 3 }: { text: string; limit?: number }): ReactNode {
  // `names` in backticks are code: show them as code, and gloss only the words around them.
  if (/`[^`\n]+`/.test(text))
    return (
      <>
        {text.split(/(`[^`\n]+`)/g).map((part, index) =>
          part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
            <code key={index} className="rounded-md border border-line bg-surface-2 px-1.5 py-px font-mono text-[0.86em] text-ink">
              {part.slice(1, -1)}
            </code>
          ) : (
            <Glossed key={index} text={part} limit={limit} />
          ),
        )}
      </>
    );
  const matches = glossaryMatches(text, limit);
  if (!matches.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const match of matches) {
    parts.push(<Fragment key={`t${at}`}>{text.slice(at, match.start)}</Fragment>);
    parts.push(
      <Term key={`g${match.start}`} entry={match.entry}>
        {text.slice(match.start, match.end)}
      </Term>,
    );
    at = match.end;
  }
  parts.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

/** Every word in the glossary, grouped, for reading through or looking one up. */
export function GlossaryPage() {
  const { base } = useRepo();
  const groups = [...new Set(GLOSSARY.map((entry) => entry.group))];
  return (
    <>
      <PageHeader title="Glossary">The developer words you’ll meet in CodeDNA, in plain English. Point at an underlined word anywhere in the app to see its meaning there.</PageHeader>
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {groups.map((group) => (
          <Card key={group} as="section" className="p-5 sm:p-6">
            <h2 className="text-[17px] font-semibold text-ink">{group}</h2>
            <dl className="mt-3 space-y-3">
              {GLOSSARY.filter((entry) => entry.group === group)
                .sort((a, b) => a.term.localeCompare(b.term))
                .map((entry) => (
                  <div key={entry.term} id={`term-${entry.term.replace(/\s+/g, '-').toLowerCase()}`} className="scroll-mt-6">
                    <dt className="text-[15px] font-semibold capitalize text-ink">{entry.term}</dt>
                    <dd className="mt-0.5 text-[14px] leading-relaxed text-muted">{entry.plain}</dd>
                  </div>
                ))}
            </dl>
          </Card>
        ))}
      </div>
      <p className="mt-6 text-[13px] text-muted">
        Missing a word? The glossary is part of CodeDNA’s code (<code className="font-mono">packages/shared/src/glossary.ts</code>), written by people, never generated. <a href={`${base}/more`} className={cn('underline underline-offset-2 hover:text-ink', focus)}>Back to More</a>
      </p>
    </>
  );
}
