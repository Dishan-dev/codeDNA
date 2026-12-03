'use client';
import dynamic from 'next/dynamic';
import { useCallback, useMemo } from 'react';
import type { ConceptId, Step } from '@codedna/shared';
import { storyCoverage } from '@/lib/coverage';
import { AiAskButton } from './ai-helper';
import { useRepo } from './repo-shell';
import { ButtonLink, PageHeader, PageMessage } from './ui';

// The player is the heaviest part of the page, so it loads on its own.
const StoryPlayer = dynamic(() => import('@codedna/learn-ui').then((module) => module.StoryPlayer), {
  ssr: false,
  loading: () => <div className="h-96 animate-pulse rounded-2xl border border-line bg-surface" aria-label="Loading the story" />,
});

/** Marks every concept on a shown step as "seen"; concept chips open the Concept Card drawer. */
export function useSeenConcepts() {
  const { dispatch, openConcept } = useRepo();
  const onStepShown = useCallback((step: Step) => step.concepts.forEach((conceptId) => dispatch({ type: 'concept.viewed', conceptId })), [dispatch]);
  const onConceptOpen = useCallback((conceptId: ConceptId) => openConcept(conceptId), [openConcept]);
  return { onStepShown, onConceptOpen };
}

export function StoryPage({ slug }: { slug: string }) {
  const { bundle, base, qa } = useRepo();
  const { onStepShown, onConceptOpen } = useSeenConcepts();
  const featureId = Object.keys(bundle.slugs).find((id) => bundle.slugs[id] === slug);
  const feature = bundle.features.find((item) => item.id === featureId);
  const coverage = useMemo(() => (feature ? storyCoverage(feature, qa.report) : undefined), [feature, qa.report]);
  if (!feature)
    return (
      <PageMessage title="That feature isn’t here">
        <p>The code may have changed since this link was made.</p>
        <ButtonLink href={base} className="mt-6">
          See all flows
        </ButtonLink>
      </PageMessage>
    );
  const lesson = Object.values(bundle.plan.lessons).find((item) => item.featureId === feature.id);
  return (
    <div>
      <ButtonLink href={`${base}/flow/${slug}`} variant="quiet" icon="back" className="-ml-2 text-sm">
        Back to the trip
      </ButtonLink>
      <div className="mb-6 mt-3">
        <PageHeader
          eyebrow={feature.page ? <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-xs text-muted">{feature.page}</span> : undefined}
          title={feature.title}
          actions={
            lesson ? (
              <ButtonLink href={`${base}/learn/${lesson.id}`} variant="secondary" icon="book">
                Open the lesson
              </ButtonLink>
            ) : undefined
          }
        >
          Watch what happens, step by step. Use ← → to move and space to play.
        </PageHeader>
      </div>
      <StoryPlayer
        feature={feature}
        concepts={bundle.plan.concepts}
        onStepShown={onStepShown}
        onConceptOpen={onConceptOpen}
        inlineConcepts={false}
        {...(coverage ? { coverage } : {})}
        stepExtra={(step) => <AiAskButton key={step.id} label="Explain this more simply" makeAsk={() => ({ kind: 'explain-step', featureId: feature.id, stepId: step.id })} />}
      />
    </div>
  );
}
