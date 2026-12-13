'use client';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon, type Choices, type StepCoverage } from '@codedna/learn-ui';
import type { ConceptId, Step } from '@codedna/shared';
import { storyCoverage } from '@/lib/coverage';
import { forksOf, holderOf } from '@/lib/flow-explorer';
import { flowTrip } from '@/lib/flow-model';
import { lineColors } from '@/lib/network';
import { cn } from '@/lib/utils';
import { AiAskButton } from './ai-helper';
import { StepWording } from './ai-wording';
import { FlowExplorer, type Shown } from './flow-explorer';
import { useReducedMotion } from './flow-strip';
import { Glossed } from './glossary';
import { useRepo } from './repo-shell';
import { LineBadge } from './transit-map';
import { ButtonLink, PageHeader, PageMessage, buttonClass, focus } from './ui';

/** Marks every concept on a shown step as "seen"; concept chips open the Concept Card drawer. */
export function useSeenConcepts() {
  const { dispatch, openConcept } = useRepo();
  const onStepShown = useCallback((step: Step) => step.concepts.forEach((conceptId) => dispatch({ type: 'concept.viewed', conceptId })), [dispatch]);
  const onConceptOpen = useCallback((conceptId: ConceptId) => openConcept(conceptId), [openConcept]);
  return { onStepShown, onConceptOpen };
}

const COVERAGE_TEXT: Record<StepCoverage, string> = { passed: 'tested and worked', failed: 'tested and broke', warning: 'tested, with something to look at', untested: 'not tested' };
const COVERAGE_DOT: Record<StepCoverage, string> = { passed: 'bg-success', failed: 'bg-danger', warning: 'bg-warning', untested: 'bg-line' };
/** How long each step stays on screen while playing. */
const STEP_MS = 2600;

/**
 * Watch it: the flow's map, played. The camera rides along the line stop by stop while each step
 * is told in plain words above it; where the code decides which way to go, it asks you. Every
 * step is a real one from the trace, with its file, line and code in the inspector.
 */
export function StoryPage({ slug }: { slug: string }) {
  const { bundle, base, qa } = useRepo();
  const { onStepShown, onConceptOpen } = useSeenConcepts();
  const reduced = useReducedMotion();
  const featureId = Object.keys(bundle.slugs).find((id) => bundle.slugs[id] === slug);
  const feature = bundle.features.find((item) => item.id === featureId);
  const [choices, setChoices] = useState<Choices>({});
  const trip = useMemo(() => (feature ? flowTrip(feature, qa.report, choices) : undefined), [feature, qa.report, choices]);
  const steps = useMemo<Shown[]>(() => (trip ? trip.items.flatMap((item) => (item.type === 'gate' ? [item.step] : item.steps)) : []), [trip]);
  const coverage = useMemo(() => (feature ? storyCoverage(feature, qa.report) : undefined), [feature, qa.report]);
  const line = useMemo(() => (feature ? lineColors(bundle).get(feature.id) : undefined), [bundle, feature]);
  const [currentId, setCurrentId] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const at = Math.max(0, steps.findIndex((step) => step.id === currentId));
  const current = steps[at];
  const full = current ? feature?.steps.find((step) => step.id === current.id) : undefined;
  const ended = at === steps.length - 1;

  useEffect(() => {
    if (full) onStepShown(full);
  }, [full, onStepShown]);
  // Playing moves on by itself and stops at the end.
  useEffect(() => {
    if (!playing) return;
    if (ended) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setCurrentId(steps[at + 1]?.id), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, at, ended, steps]);

  if (!feature || !trip || !current)
    return (
      <PageMessage title="That feature isn’t here">
        <p>The code may have changed since this link was made.</p>
        <ButtonLink href={base} className="mt-6">
          See all flows
        </ButtonLink>
      </PageMessage>
    );
  const lesson = Object.values(bundle.plan.lessons).find((item) => item.featureId === feature.id);
  const forks = forksOf(feature, trip, choices).get(holderOf(trip.items, current.id)) ?? [];
  const fork = forks.find((item) => item.branch.stepId === current.id);
  const go = (index: number) => setCurrentId(steps[Math.max(0, Math.min(steps.length - 1, index))]?.id);
  const choose = (branchId: string, outcomeId: string, next?: string) => {
    setChoices((now) => ({ ...now, [branchId]: outcomeId }));
    if (next) setCurrentId(next);
  };
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('[role="group"][aria-roledescription="flow map"], input, textarea')) return;
    if (event.key === 'ArrowRight') go(at + 1);
    else if (event.key === 'ArrowLeft') go(at - 1);
    else if (event.key === ' ' && (event.target as HTMLElement) === event.currentTarget) setPlaying((now) => !now && !ended);
    else return;
    event.preventDefault();
  };
  const state = coverage?.[current.id] ?? 'untested';

  return (
    <div style={line ? ({ '--line': line.color } as CSSProperties) : undefined}>
      <ButtonLink href={`${base}/flow/${slug}`} variant="quiet" icon="back" className="-ml-2 text-sm">
        Back to the trip
      </ButtonLink>
      <div className="mb-5 mt-3">
        <PageHeader
          eyebrow={feature.page ? <span className="rounded border border-line bg-surface px-2 py-0.5 font-mono text-xs text-muted">{feature.page}</span> : undefined}
          title={
            <span className="flex items-center gap-3">
              {line ? <LineBadge line={line} size="lg" /> : null}
              {feature.title}
            </span>
          }
          actions={
            lesson ? (
              <ButtonLink href={`${base}/learn/${lesson.id}`} variant="secondary" icon="book">
                Open the lesson
              </ButtonLink>
            ) : undefined
          }
        >
          Ride the line: each step of the real code, in order, on the map. Use ← → to move and space to play.
        </PageHeader>
      </div>

      <section aria-label={`Story: ${feature.title}`} tabIndex={0} onKeyDown={onKey} className={cn('rounded-xl border border-line glass', focus)}>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4 border-b border-line p-4 sm:p-5">
          <div className="min-w-0 flex-1 basis-[420px]">
            <p className="flex flex-wrap items-center gap-2 text-[12.5px] font-bold text-muted">
              <span className="rounded bg-accent px-2 py-0.5 text-on-accent">{`Step ${at + 1} of ${steps.length}`}</span>
              <span>{`${current.code.path}:${current.code.highlightLine}`}</span>
              {coverage ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn('h-2 w-2 rounded-full', COVERAGE_DOT[state])} aria-hidden="true" />
                  {COVERAGE_TEXT[state]}
                </span>
              ) : null}
            </p>
            <h2 className="mt-2 text-[24px] font-extrabold leading-tight text-ink sm:text-[28px]" aria-live="polite">
              {current.title}
            </h2>
            {current.plain && current.plain !== current.title ? (
              <p className="mt-1.5 max-w-3xl text-[15.5px] leading-relaxed text-ink/80">
                {full ? <StepWording featureId={feature.id} step={full} fallback={<Glossed text={current.plain} />} /> : <Glossed text={current.plain} />}
              </p>
            ) : null}
            {full?.concepts.length ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-bold text-muted">Ideas here</span>
                {full.concepts.map((id) => (
                  <button key={id} type="button" onClick={() => onConceptOpen(id)} className={cn('rounded-md border border-line bg-surface-2 px-2.5 py-1 text-[13px] font-semibold text-ink hover:border-accent/60', focus)}>
                    {bundle.plan.concepts[id]?.name ?? id}
                  </button>
                ))}
              </div>
            ) : null}
            {fork ? (
              <div className="mt-4 rounded-lg border border-warning/50 bg-warning-soft/50 p-3">
                <p className="text-[13.5px] text-ink">
                  <span className="font-bold">The code asks:</span> <code className="font-mono text-[13px]">{`if (${fork.condition})`}</code> Which way should we follow?
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {fork.ways.map((way) => (
                    <button key={way.outcomeId} type="button" aria-pressed={way.chosen} onClick={() => choose(fork.branch.id, way.outcomeId, way.next?.id)} className={cn('rounded-md border px-3 py-1.5 text-left text-[13px] font-semibold', way.chosen ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:border-accent/60', focus)}>
                      {`${way.label}${way.next ? ` → ${way.next.title}` : ''}`}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {full ? <AiAskButton key={full.id} label="Explain this more simply" makeAsk={() => ({ kind: 'explain-step', featureId: feature.id, stepId: full.id })} className="mt-3" /> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button type="button" onClick={() => go(at - 1)} disabled={at === 0} className={cn(buttonClass('secondary'), 'disabled:opacity-40')}>
              <Icon name="back" className="h-4 w-4" />
              Back
            </button>
            {ended ? (
              <button
                type="button"
                onClick={() => {
                  go(0);
                  setPlaying(true);
                }}
                className={buttonClass()}
              >
                <Icon name="play" className="h-4 w-4" />
                Replay
              </button>
            ) : (
              <button type="button" onClick={() => setPlaying((now) => !now)} className={buttonClass()}>
                <Icon name={playing ? 'pause' : 'play'} className="h-4 w-4" />
                {playing ? 'Pause' : 'Play'}
              </button>
            )}
            <button type="button" onClick={() => go(at + 1)} disabled={ended} className={cn(buttonClass('secondary'), 'disabled:opacity-40')}>
              Next
              <Icon name="next" className="h-4 w-4" />
            </button>
          </div>
        </div>
        {/* Every step, as a row of stops you can jump to. */}
        <ol aria-label="Steps" className="flex gap-1 overflow-x-auto border-b border-line px-4 py-2.5 sm:px-5">
          {steps.map((step, index) => {
            const tested = coverage?.[step.id] ?? 'untested';
            return (
              <li key={step.id} className="flex items-center">
                {index ? <span className={cn('h-[3px] w-3 rounded-full', index <= at ? 'bg-[rgb(var(--line))]' : 'bg-line')} aria-hidden="true" /> : null}
                <button
                  type="button"
                  onClick={() => go(index)}
                  aria-current={index === at ? 'step' : undefined}
                  aria-label={`Step ${index + 1}: ${step.title}${coverage ? `, ${COVERAGE_TEXT[tested]}` : ''}`}
                  className={cn('relative grid h-7 min-w-7 place-items-center rounded-full border-[3px] px-1 text-[11px] font-extrabold tabular-nums', index === at ? 'border-accent bg-accent text-on-accent' : index < at ? 'border-[rgb(var(--line))] bg-code text-ink' : 'border-line bg-code text-muted', step.confidence === 'gap' && index !== at && 'border-dashed', focus)}
                >
                  {step.confidence === 'gap' ? '?' : index + 1}
                  {coverage && tested !== 'untested' ? <span className={cn('absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-surface', COVERAGE_DOT[tested])} aria-hidden="true" /> : null}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="p-4 sm:p-5">
          <FlowExplorer feature={feature} trip={trip} choices={choices} shown={current} base={base} onPick={(step) => setCurrentId(step.id)} onChoose={choose} walkButtons={false} />
        </div>
      </section>
      {reduced ? <p className="mt-2 text-[12px] text-muted">Motion is reduced on this device, so the map jumps from stop to stop instead of gliding.</p> : null}
    </div>
  );
}
