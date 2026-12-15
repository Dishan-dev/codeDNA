'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CodePanel, ConceptChip, Icon, RichText } from '@codedna/learn-ui';
import { bugLessonsFrom, type BugLesson } from '@codedna/shared';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { focus } from './ui';

/** One bug as a mini-lesson: what happened, the idea, the line, the fix, and one question. */
export function BugLessonCard({ lesson, compact = false }: { lesson: BugLesson; compact?: boolean }) {
  const { bundle, dispatch, openConcept } = useRepo();
  const [picked, setPicked] = useState<string>();
  const right = picked === lesson.question.answerId;
  return (
    <article className={cn('rounded-xl border p-4 sm:p-5', lesson.severity === 'failed' ? 'border-danger/30 bg-danger-soft/25' : 'border-warning/40 bg-warning-soft/25')}>
      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
        <Icon name="lightbulb" className="h-3.5 w-3.5" /> Bug lesson
      </p>
      <h3 className="mt-1 text-[17px] font-semibold text-ink">{lesson.title}</h3>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink/90">{lesson.whatHappened}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted">The idea behind it:</span>
        <ConceptChip id={lesson.conceptId} concept={bundle.plan.concepts[lesson.conceptId]} onOpen={(id) => openConcept(id)} />
      </div>
      <p className="mt-2 text-[14px] leading-relaxed text-ink/90">
        <RichText text={lesson.why} />
      </p>
      {lesson.code && !compact ? (
        <div className="mt-3">
          <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider text-muted">Where to look</p>
          <CodePanel code={lesson.code} />
        </div>
      ) : lesson.code ? (
        <p className="mt-2 font-mono text-[12px] text-muted">{`${lesson.code.path}:${lesson.code.highlightLine}`}</p>
      ) : null}
      <fieldset className="mt-4">
        <legend className="text-[14px] font-semibold text-ink">{lesson.question.prompt}</legend>
        <div className="mt-2 grid gap-2">
          {lesson.question.options.map((option) => {
            const chosen = picked === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={chosen}
                disabled={right}
                onClick={() => {
                  setPicked(option.id);
                  dispatch({ type: 'concept.viewed', conceptId: lesson.conceptId });
                }}
                className={cn(
                  'min-h-[44px] rounded-xl border-2 px-3 py-2 text-left text-[14px] transition-colors',
                  chosen && option.id === lesson.question.answerId ? 'border-success bg-success-soft text-ink' : chosen ? 'border-danger bg-danger-soft text-ink' : 'border-line bg-surface text-ink hover:border-accent/60',
                  focus,
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {picked ? (
          <p className={cn('mt-2 text-[13.5px] leading-relaxed', right ? 'text-success' : 'text-ink')} role="status">
            {right ? 'Right. ' : 'Not quite. '}
            <RichText text={lesson.question.explanation} />
          </p>
        ) : null}
      </fieldset>
    </article>
  );
}

/** "Lessons from your bugs": every bug the last QA run found, as mini-lessons. */
export function BugLessonsSection() {
  const { bundle, qa, base } = useRepo();
  const lessons = useMemo(() => bugLessonsFrom(qa.report, bundle.features), [qa.report, bundle.features]);
  const [all, setAll] = useState(false);
  if (!lessons.length) return null;
  const shown = all ? lessons : lessons.slice(0, 2);
  return (
    <section aria-labelledby="bug-lessons" className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="bug-lessons" className="text-xl font-semibold tracking-tight text-ink">
            Lessons from your bugs
          </h2>
          <p className="mt-1 text-[14px] text-muted">{`The last QA run found ${lessons.length} thing${lessons.length === 1 ? '' : 's'} worth learning from. Each one points at the line to look at.`}</p>
        </div>
        <Link href={bundle.source === 'local' ? `${base}/qa` : `${base}/qa/reports`} className={cn('text-[14px] font-medium text-accent hover:underline', focus)}>
          Open QA flows →
        </Link>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {shown.map((lesson) => (
          <BugLessonCard key={lesson.id} lesson={lesson} compact />
        ))}
      </div>
      {lessons.length > 2 ? (
        <button type="button" onClick={() => setAll(!all)} className={cn('mt-3 text-[14px] font-medium text-accent hover:underline', focus)}>
          {all ? 'Show fewer' : `Show all ${lessons.length}`}
        </button>
      ) : null}
    </section>
  );
}
