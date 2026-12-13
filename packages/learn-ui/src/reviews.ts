import type { FlowPrediction, LearningPlan, Lesson, Progress, ReviewRating, ReviewSchedule } from '@codedna/shared';
import { createEmptyCard, fsrs, Rating, type Card } from 'ts-fsrs';

const scheduler = fsrs({ enable_fuzz: false });
const grades = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy } as const;

function storeCard(card: Card): ReviewSchedule['card'] {
  const { due, last_review, ...rest } = card;
  return { ...rest, due: due.getTime(), ...(last_review ? { last_review: last_review.getTime() } : {}) };
}

export function newReview(contentHash: string, now: number): ReviewSchedule {
  return { contentHash, card: storeCard(createEmptyCard(now)) };
}

export function gradeReview(review: ReviewSchedule, rating: ReviewRating, now: number): ReviewSchedule {
  if (!Number.isFinite(now) || now < review.card.due || now <= (review.card.last_review ?? -Infinity)) return review;
  const card = scheduler.next(review.card, now, grades[rating]).card;
  return { ...review, card: storeCard(card) };
}

export interface DueReview {
  lesson: Lesson;
  question: FlowPrediction;
  due: number;
}

/** Old lesson revisions and removed questions never surface as practice cards. */
export function dueReviews(plan: Pick<LearningPlan, 'lessons'>, progress: Progress, now: number): DueReview[] {
  const due: DueReview[] = [];
  for (const [lessonId, entry] of Object.entries(progress.lessons)) {
    const lesson = plan.lessons[lessonId];
    if (!entry.reviews || !lesson) continue;
    for (const question of lesson.predictions ?? []) {
      const review = entry.reviews[question.id];
      if (review?.contentHash === lesson.contentHash && review.card.due <= now) {
        due.push({ lesson, question, due: review.card.due });
      }
    }
  }
  return due.sort((a, b) => a.due - b.due);
}
