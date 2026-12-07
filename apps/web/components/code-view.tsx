'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { CONCEPT_TINT, ConceptChip, Icon } from '@codedna/learn-ui';
import type { ConceptId } from '@codedna/shared';
import { codeFiles, type CodeFile, type CodeLine } from '@/lib/code-view';
import { cn } from '@/lib/utils';
import { AiAskButton } from './ai-helper';
import { useRepo } from './repo-shell';
import { Card, PageHeader, focus } from './ui';

function FileBody({ file, selected, onSelect }: { file: CodeFile; selected?: number; onSelect: (line: number) => void }) {
  const { bundle } = useRepo();
  return (
    <div className="space-y-3">
      {file.blocks.map((block, index) => (
        <figure key={block.startLine} className="overflow-hidden rounded-xl border border-line bg-code">
          {index > 0 ? <p className="border-b border-line bg-surface px-4 py-1 text-[11.5px] text-muted">{`… lines ${file.blocks[index - 1]!.endLine + 1}–${block.startLine - 1} aren’t part of any lesson`}</p> : null}
          <pre tabIndex={0} aria-label={`${file.path} lines ${block.startLine}–${block.endLine}`} className="overflow-x-auto py-2 text-[13px] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
            <code className="block min-w-max font-mono">
              {block.lines.map((line) => (
                <Line key={line.number} line={line} selected={selected === line.number} onSelect={onSelect} names={(id) => bundle.plan.concepts[id]?.name ?? id} />
              ))}
            </code>
          </pre>
        </figure>
      ))}
    </div>
  );
}

function Line({ line, selected, onSelect, names }: { line: CodeLine; selected: boolean; onSelect: (line: number) => void; names: (id: ConceptId) => string }) {
  const tint = line.concepts[0] ? CONCEPT_TINT[line.concepts[0]] : undefined;
  return (
    <span className={cn('flex pr-4', selected ? 'bg-accent-soft' : line.concepts.length ? 'bg-surface-2/60' : '')}>
      <span className="w-[3px] shrink-0" style={tint ? { backgroundColor: tint } : undefined} aria-hidden="true" />
      <button
        type="button"
        onClick={() => onSelect(line.number)}
        aria-pressed={selected}
        aria-label={`Line ${line.number}${line.concepts.length ? `, shows ${line.concepts.map(names).join(' and ')}` : ''}`}
        className={cn('w-12 shrink-0 select-none pr-3 text-right tabular-nums hover:text-accent', selected ? 'font-semibold text-accent' : 'text-muted', focus)}
      >
        {line.number}
      </button>
      <span className="whitespace-pre text-ink">{line.text || ' '}</span>
      {line.concepts.length ? (
        <span className="ml-4 flex shrink-0 items-center gap-1 font-sans text-[11px]" aria-hidden="true">
          {line.concepts.map((id) => (
            <span key={id} className="rounded-full border border-line bg-surface px-1.5 leading-5 text-muted">
              {names(id)}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The Code view: every file CodeDNA shows code from, with the ideas on each line and the lessons
 * that use it. Click a line number to see which steps point at it (and ask the AI helper about it).
 */
export function CodeView() {
  const { bundle, base, openConcept } = useRepo();
  const files = useMemo(() => codeFiles(bundle), [bundle]);
  const [query, setQuery] = useState('');
  const [concept, setConcept] = useState<ConceptId | ''>('');
  const [path, setPath] = useState<string>();
  const [line, setLine] = useState<number>();
  useEffect(() => {
    // A link can open a file: #app/actions/orders.ts
    const wanted = decodeURIComponent(window.location.hash.slice(1));
    setPath(files.some((file) => file.path === wanted) ? wanted : files[0]?.path);
  }, [files]);
  const shown = files.filter((file) => (!query || file.path.toLowerCase().includes(query.toLowerCase())) && (!concept || file.concepts.includes(concept)));
  const file = files.find((item) => item.path === path);
  const chosen = file?.blocks.flatMap((block) => block.lines).find((item) => item.number === line);
  const allConcepts = [...new Set(files.flatMap((item) => item.concepts))];
  const pick = (next: string) => {
    setPath(next);
    setLine(undefined);
    try {
      window.history.replaceState(null, '', `#${encodeURIComponent(next)}`);
    } catch {
      // The address just doesn't change.
    }
  };
  const unread = (bundle.files?.length ?? 0) - files.length;

  return (
    <div>
      <PageHeader title="Code" eyebrow={<span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Understand</span>}>
        {`The parts of your code the lessons use, file by file. Coloured lines show an idea in action; click a line number to see which steps point at it.`}
      </PageHeader>
      {!files.length ? (
        <Card className="mt-6">
          <p className="text-muted">CodeDNA didn’t find code to show for this project yet.</p>
        </Card>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
          <nav aria-label="Files" className="min-w-0 space-y-3">
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a file" aria-label="Find a file" className={cn('h-10 w-full rounded-xl border border-line bg-surface px-3 text-[14px] text-ink', focus)} />
            <select value={concept} onChange={(event) => setConcept(event.target.value as ConceptId | '')} aria-label="Only files that show an idea" className={cn('h-10 w-full rounded-xl border border-line bg-surface px-3 text-[14px] text-ink', focus)}>
              <option value="">Every idea</option>
              {allConcepts.map((id) => (
                <option key={id} value={id}>
                  {bundle.plan.concepts[id]?.name ?? id}
                </option>
              ))}
            </select>
            <ul className="max-h-[60vh] space-y-1 overflow-y-auto pr-1">
              {shown.map((item) => (
                <li key={item.path}>
                  <button
                    type="button"
                    onClick={() => pick(item.path)}
                    aria-current={item.path === path ? 'true' : undefined}
                    className={cn('w-full rounded-xl px-3 py-2 text-left transition-colors', item.path === path ? 'bg-accent-soft' : 'hover:bg-surface-2', focus)}
                  >
                    <span className="block truncate font-mono text-[12.5px] text-ink" title={item.path}>
                      {item.path}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted">
                      <span className="flex gap-0.5" aria-hidden="true">
                        {item.concepts.slice(0, 6).map((id) => (
                          <span key={id} className="h-2 w-2 rounded-full" style={{ backgroundColor: CONCEPT_TINT[id] }} />
                        ))}
                      </span>
                      {`${item.lessons.length} lesson${item.lessons.length === 1 ? '' : 's'}`}
                    </span>
                  </button>
                </li>
              ))}
              {!shown.length ? <li className="px-3 py-2 text-[13px] text-muted">No file matches.</li> : null}
            </ul>
            {unread > 0 ? <p className="px-1 text-[12px] text-muted">{`${unread} more file${unread === 1 ? '' : 's'} were read but aren’t part of a lesson. The Developer view lists them.`}</p> : null}
          </nav>

          {file ? (
            <Card className="min-w-0 p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-all font-mono text-[16px] font-semibold text-ink">{file.path}</h2>
                  <p className="mt-0.5 text-[13px] text-muted">{file.lines ? `${file.lines} lines · showing the ones lessons use` : 'Showing the lines lessons use'}</p>
                </div>
              </div>
              {file.concepts.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {file.concepts.map((id) => (
                    <ConceptChip key={id} id={id} concept={bundle.plan.concepts[id]} onOpen={(conceptId) => openConcept(conceptId)} />
                  ))}
                </div>
              ) : null}
              {file.lessons.length ? (
                <div className="mt-4">
                  <p className="text-[12px] font-semibold uppercase tracking-wider text-muted">Used in these lessons</p>
                  <ul className="mt-1.5 flex flex-wrap gap-2">
                    {file.lessons.map((lesson) => (
                      <li key={lesson.id}>
                        <Link href={`${base}/learn/${lesson.id}`} className={cn('inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13.5px] font-medium text-ink hover:border-accent/50', focus)}>
                          <Icon name="book" className="h-3.5 w-3.5 text-accent" /> {lesson.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {chosen ? (
                <div className="mt-4 rounded-xl border border-accent/30 bg-accent-soft/30 p-3.5" aria-live="polite">
                  <p className="text-[14px] font-semibold text-ink">{`Line ${chosen.number}`}</p>
                  {chosen.steps.length ? (
                    <ul className="mt-1 space-y-0.5 text-[13.5px] text-ink/90">
                      {chosen.steps.map((step) => {
                        const slug = bundle.slugs[step.featureId];
                        const feature = bundle.features.find((item) => item.id === step.featureId);
                        return (
                          <li key={`${step.featureId}-${step.title}`}>
                            {`“${step.title}” in `}
                            {slug ? (
                              <Link href={`${base}/flow/${slug}`} className={cn('font-medium text-accent hover:underline', focus)}>
                                {feature?.title ?? 'its story'}
                              </Link>
                            ) : (
                              (feature?.title ?? 'a feature')
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[13.5px] text-muted">No story step points exactly at this line; it’s shown for context.</p>
                  )}
                  <AiAskButton key={`${file.path}:${chosen.number}`} className="mt-3" label={`Ask about line ${chosen.number}`} makeAsk={() => ({ kind: 'ask-line', path: file.path, line: chosen.number })} />
                </div>
              ) : null}
              <div className="mt-4">
                <FileBody file={file} {...(line !== undefined ? { selected: line } : {})} onSelect={(next) => setLine(next === line ? undefined : next)} />
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
