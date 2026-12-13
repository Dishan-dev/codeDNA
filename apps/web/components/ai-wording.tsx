'use client';
import { useEffect, useId, useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import type { AiText, ExplainAsk, ExplainResult } from '@codedna/shared';
import { useAi } from '@/lib/ai';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { focus } from './ui';

/** One fact as a readable line: `usedInFlows: Place order, Apply coupon`. */
const factLine = (value: unknown) => (Array.isArray(value) ? value.join(', ') : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value));

/** The "AI wording" tag: tapping it shows the facts the text came from. */
function Tagged({ result, label }: { result: AiText; label?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-4">
      {label ? <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted">{label}</p> : null}
      <p className={cn('whitespace-pre-line text-[15px] leading-relaxed text-ink', label && 'mt-1')}>{result.text}</p>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={cn('mt-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] font-medium text-muted hover:text-ink', focus)}>
        <Icon name="star" className="h-3 w-3" /> AI wording
        <Icon name="next" className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} />
      </button>
      {open ? (
        <div id={id} className="mt-3 rounded-xl border border-line bg-code p-3 text-[12.5px]">
          <p className="text-muted">{`Written by ${result.model}${result.source === 'cache' ? ' (saved from before)' : ''} from only these facts CodeDNA found in the code. Anything else it named would have been thrown away.`}</p>
          <dl className="mt-2 space-y-1 font-mono text-[12px]">
            {Object.entries(result.facts).map(([key, value]) => (
              <div key={key} className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-3">
                <dt className="truncate text-muted">{key}</dt>
                <dd className="whitespace-pre-wrap break-words text-ink">{factLine(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Plain words from the AI layer for one packet of facts, when the person switched AI wording on.
 * Off, not ready, or failed: nothing is shown, and the template text around it stands alone.
 */
export function AiWording({ ask, label, onResult }: { ask: ExplainAsk; label?: string; onResult?: (result: ExplainResult | undefined) => void }) {
  const { bundle } = useRepo();
  const ai = useAi(bundle);
  const [state, setState] = useState<{ loading: boolean; result?: ExplainResult }>({ loading: false });
  const key = JSON.stringify(ask);
  const { explain } = ai;
  const wanted = ai.wording.on && !!ai.wording.provider;
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    setState({ loading: true });
    void explain(JSON.parse(key) as ExplainAsk).then((result) => {
      if (!active) return;
      setState({ loading: false, ...(result ? { result } : {}) });
      onResult?.(result);
    });
    return () => {
      active = false;
    };
    // onResult is a callback from the parent; the ask itself is what matters.
  }, [key, wanted, explain]);
  if (!wanted) return null;
  if (state.loading) return <p className="animate-pulse text-[13.5px] text-muted" role="status">Writing it in plain words…</p>;
  const result = state.result;
  if (!result) return null;
  if (result.source === 'template') return <p className="text-[12.5px] text-muted">{`CodeDNA’s own wording is shown: ${result.reason}`}</p>;
  return <Tagged result={result} label={label} />;
}

/** The one switch: "Send short code facts to <provider> for friendlier explanations." */
export function AiWordingSwitch() {
  const { bundle } = useRepo();
  const ai = useAi(bundle);
  const id = useId();
  const provider = ai.wording.provider;
  const state =
    ai.where === 'hosted'
      ? 'Works when you open your project with “codedna” on your computer, with your own Anthropic or Gemini key, or a local model through Ollama.'
      : ai.where === 'checking'
        ? 'Checking…'
        : provider
          ? `Facts go to ${provider}. Answers are saved in .codedna/ai-cache.json, so each is paid for once.`
          : (ai.wording.reason ?? 'Set ANTHROPIC_API_KEY or GEMINI_API_KEY, or CODEDNA_AI_PROVIDER=ollama, when you run “codedna”.');
  return (
    <div className="rounded-xl border border-line glass p-5 shadow-card">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id={id} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Icon name="star" className="h-4 w-4 text-accent" />
            {`Send short code facts to ${provider ?? 'an AI model'} for friendlier explanations`}
          </p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-muted">A file card gets a one-sentence summary, and a broken flow its likely cause. Only a few facts CodeDNA found are sent, never whole files, and an answer naming anything CodeDNA didn’t find is thrown away. {state}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={ai.wording.on}
          aria-labelledby={id}
          onClick={() => ai.wording.setOn(!ai.wording.on)}
          className={cn('relative mt-1 h-7 w-12 shrink-0 rounded-full transition-colors', ai.wording.on ? 'bg-accent' : 'bg-line', focus)}
        >
          <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-surface shadow-card transition-transform', ai.wording.on ? 'translate-x-[22px]' : 'translate-x-0.5')} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
