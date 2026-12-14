'use client';
import { useId } from 'react';
import { RichText } from '@codedna/learn-ui';
import { flowOverview, type Feature } from '@codedna/shared';
import { AiAskButton } from './ai-helper';

export function FlowExplanation({ feature }: { feature: Feature }) {
  const heading = useId();
  const { steps, partial } = flowOverview(feature);

  return (
    <section aria-labelledby={heading} className="glass mt-6 max-w-3xl rounded-xl border border-line p-4 sm:p-5">
      <h2 id={heading} className="text-[17px] font-semibold text-ink">What happens in this flow</h2>
      {steps.length ? (
        <ol className="mt-3 space-y-2 text-[14px] leading-relaxed text-muted">
          {steps.map(({ number, action, conditional }) => (
            <li key={number} className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-2">
              <span className="text-[12px] font-semibold text-accent">Step {number}</span>
              <span>
                {conditional ? <span className="font-medium text-ink">On some paths. </span> : null}
                <RichText text={feature.steps[number - 1]?.plain || action} />
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {partial || !steps.length ? (
        <p className="mt-3 text-[13px] text-muted">{steps.length ? 'CodeDNA could only follow part of this flow.' : 'CodeDNA could not trace what happens in this flow.'}</p>
      ) : null}
      {steps.length ? (
        <AiAskButton
          className="mt-3"
          label="Ask AI to explain this flow"
          discoverable
          makeAsk={() => ({ kind: 'explain-flow', featureId: feature.id })}
        />
      ) : null}
    </section>
  );
}
