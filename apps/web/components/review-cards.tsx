'use client';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { RichText, buttonClass, dueReviews } from '@codedna/learn-ui';
import type { ReviewRating } from '@codedna/shared';
import { useRepo } from './repo-shell';
import { Card } from './ui';

const RATINGS: { id: ReviewRating; label: string }[] = [
  { id: 'again', label: 'Again' },
  { id: 'hard', label: 'Hard' },
  { id: 'good', label: 'Good' },
  { id: 'easy', label: 'Easy' },
];

export function ReviewCards() {
  const { base, bundle, progress, progressLoaded, dispatch } = useRepo();
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<string>();
  const id = useId();
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  if (!progressLoaded) return null;
  const due = dueReviews(bundle.plan, progress, now);
  const active = due[0];
  const question = active?.question;
  const answer = question?.options.find((option) => option.id === question.answerId);
  const grade = (rating: ReviewRating) => {
    if (!active || !question) return;
    const reviewedAt = Date.now();
    dispatch({ type: 'review.graded', lessonId: active.lesson.id, challengeId: question.id, contentHash: active.lesson.contentHash, rating, reviewedAt });
    setNow(reviewedAt);
    setRevealed(undefined);
  };
  return (
    <Card as="section" className="space-y-3 p-4 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink" aria-live="polite">{due.length} {due.length === 1 ? 'card' : 'cards'} to review</h2>
        {active ? <button type="button" className={buttonClass('secondary')} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? 'Close review' : 'Review cards'}</button> : null}
      </div>
      {open ? (
        <div id={id} className="space-y-3">
          {active && question ? (
            <>
              <Link className="text-sm font-medium text-accent hover:underline" href={`${base}/learn/${active.lesson.id}`}>{active.lesson.title}</Link>
              <p className="text-[15px] text-ink"><RichText text={question.prompt} /></p>
              {revealed === question.id ? (
                <>
                  {answer ? <p className="break-words text-sm font-semibold text-ink">{answer.label}</p> : null}
                  <p className="text-sm text-muted"><RichText text={question.explanation} /></p>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="How well did you remember?">
                    {RATINGS.map(({ id, label }) => <button key={id} type="button" className={buttonClass(id === 'good' ? 'primary' : 'secondary')} onClick={() => grade(id)}>{label}</button>)}
                  </div>
                </>
              ) : (
                <button type="button" className={buttonClass('primary')} onClick={() => setRevealed(question.id)}>Show answer</button>
              )}
            </>
          ) : <p className="text-sm text-muted">You’re caught up for now.</p>}
        </div>
      ) : null}
    </Card>
  );
}
