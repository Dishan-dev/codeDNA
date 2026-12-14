'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Icon } from '@codedna/learn-ui';
import { AI_MAX_TEXT, aiPromptFor, type AiAsk, type AiAskResult, type AiPrompt, type Feature } from '@codedna/shared';
import type { AiState } from '@/lib/ai';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { Segmented, focus } from './ui';

const CONSENT_KEY = 'codedna:tutor-facts-consent';
const consented = (key: string) => {
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};

const button = cn('inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-accent/40 bg-accent-soft/60 px-3 text-[13.5px] font-medium text-accent transition-colors hover:border-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50', focus);

/** A native dialog: focus trap, Esc to close and a backdrop for free. */
function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={onClose} onClose={onClose} className="w-[min(94vw,640px)] rounded-xl border border-line bg-surface p-0 text-ink shadow-lift backdrop:bg-black/60">
      <div className="max-h-[85vh] overflow-y-auto p-5 sm:p-6">
        <h2 id={titleId} className="text-lg font-semibold text-ink">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

/** How to turn the helper on, for the hosted site or a run without a key. */
function HowToTurnOn({ ai }: { ai: AiState }) {
  const [shell, setShell] = useState<'powershell' | 'unix'>('powershell');
  useEffect(() => {
    if (!/Windows/i.test(navigator.userAgent)) setShell('unix');
  }, []);
  const powershell = shell === 'powershell';
  const run = powershell ? 'npx.cmd' : 'npx';
  const pnpm = powershell ? 'pnpm.cmd' : 'pnpm';
  const key = powershell ? '$env:GEMINI_API_KEY = "your-gemini-key"' : 'export GEMINI_API_KEY="your-gemini-key"';

  return (
    <div className="mt-3 space-y-3 text-[14.5px] leading-relaxed text-ink/90">
      {ai.where === 'hosted' ? (
        <p>This project is open in the web app. Open a local copy with the CodeDNA CLI to use the AI helper.</p>
      ) : (
        <p>{ai.reason ?? 'The AI helper needs an Anthropic or Gemini API key.'}</p>
      )}
      <Segmented label="Terminal" value={shell} onChange={setShell} options={[
        { id: 'powershell', label: 'PowerShell' },
        { id: 'unix', label: 'macOS or Linux' },
      ]} />
      <p>From the folder of the app you want to learn, set your key and start CodeDNA. You can also use <code>ANTHROPIC_API_KEY</code> with an Anthropic key.</p>
      <pre className="overflow-x-auto rounded-lg border border-line bg-code p-3 font-mono text-[12.5px]" tabIndex={0}>
        {`${key}\n${run} codedna-cli --no-test`}
      </pre>
      <details>
        <summary className={cn('cursor-pointer rounded text-[13px] font-medium text-accent', focus)}>Running from the CodeDNA source checkout?</summary>
        <p className="mt-2 text-[13px] text-muted">Add your key to <code>apps/web/.env.local</code>. Build CodeDNA once and run this from the CodeDNA folder, using the path to the app you want to learn.</p>
        <pre className="mt-2 overflow-x-auto rounded-lg border border-line bg-code p-3 font-mono text-[12.5px]" tabIndex={0}>
          {`${pnpm} build\n${pnpm} codedna "<path-to-your-app>" --no-test`}
        </pre>
      </details>
      <p className="text-[13px] text-muted">Open the address printed in the terminal, usually <code>http://localhost:3737</code>. CodeDNA asks you to review the traced facts before sending them.</p>
    </div>
  );
}

/** Preview the facts and learner context that the local tutor sends. */
function Consent({ prompt, model, provider, onSend, onCancel }: { prompt: AiPrompt; model?: string; provider?: string; onSend: (remember: boolean) => void; onCancel: () => void }) {
  const [remember, setRemember] = useState(false);
  return (
    <>
      <p className="mt-2 text-[14.5px] leading-relaxed text-ink/90">
        {`The traced facts and your message go to ${provider ?? 'your provider'}${model ? ` (${model})` : ''}.`}
      </p>
      <details className="mt-3" open>
        <summary className={cn('cursor-pointer text-[13px] font-medium text-accent', focus)}>Traced facts and your message</summary>
        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-code p-3 font-mono text-[12px] leading-5" tabIndex={0}>
          {prompt.user}
        </pre>
      </details>
      <details className="mt-2">
        <summary className={cn('cursor-pointer text-[13px] font-medium text-accent', focus)}>The instructions sent with it</summary>
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-code p-3 font-mono text-[12px] leading-5" tabIndex={0}>
          {prompt.system}
        </pre>
      </details>
      <label className="mt-4 flex items-center gap-2 text-[13.5px] text-ink">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="h-4 w-4 accent-[rgb(var(--color-accent))]" />
        Don’t ask again until I close this tab
      </label>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className={cn('min-h-[44px] rounded-xl border border-line px-4 text-[14px] font-medium text-ink hover:border-accent/50', focus)}>
          Cancel
        </button>
        <button type="button" onClick={() => onSend(remember)} className={cn('min-h-[44px] rounded-xl bg-accent px-4 text-[14px] font-medium text-on-accent shadow-card hover:bg-accent/90', focus)}>
          Send to AI helper
        </button>
      </div>
    </>
  );
}

function Answer({ result, onClose }: { result: Exclude<AiAskResult, { problem: string }>; onClose: () => void }) {
  const { base } = useRepo();
  const { text, source, reason, reference } = result;
  return (
    <div className="mt-3 rounded-xl border border-accent/30 bg-accent-soft/40 p-4" aria-live="polite">
      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-accent">
        <Icon name={source === 'template' ? 'code' : 'star'} className="h-3.5 w-3.5" /> {source === 'template' ? 'From the traced code' : 'AI helper'}
      </p>
      <div className="mt-1.5 space-y-2 text-[14.5px] leading-relaxed text-ink">
        {text.split(/\n{2,}/).map((part, index) => (
          <p key={index} className="whitespace-pre-wrap">
            {part}
          </p>
        ))}
      </div>
      {reference ? <Link href={`${base}/file/${reference.file.split('/').map(encodeURIComponent).join('/')}`} className={cn('mt-2 block text-[12.5px] text-accent underline-offset-4 hover:underline', focus)}>{`${reference.file}, line ${reference.line}`}</Link> : null}
      <div className="mt-2 flex items-center justify-between gap-2">
        {source === 'template' && reason ? <p className="text-[12px] text-muted">{reason}</p> : null}
        <button type="button" onClick={onClose} className={cn('text-[12.5px] font-medium text-accent hover:underline', focus)}>
          Hide
        </button>
      </div>
    </div>
  );
}

/**
 * Asks the AI helper, with consent first. `makeAsk` runs at click time (so a text box's current
 * words are used).
 */
export function useAiAsk() {
  const { ai, bundle } = useRepo();
  const consentKey = bundle.source === 'local' ? CONSENT_KEY : `${CONSENT_KEY}:hosted:${ai.provider ?? ''}`;
  const [pending, setPending] = useState<{ ask: AiAsk; prompt: AiPrompt } | undefined>();
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Exclude<AiAskResult, { problem: string }>>();
  const [problem, setProblem] = useState<string>();

  const send = async (ask: AiAsk) => {
    setBusy(true);
    setProblem(undefined);
    const result = await ai.ask(ask);
    setBusy(false);
    if ('text' in result) setAnswer(result);
    else setProblem(result.problem);
  };
  const start = (ask: AiAsk) => {
    setAnswer(undefined);
    setProblem(undefined);
    if (ai.where !== 'ready') return setHelp(true);
    const prompt = aiPromptFor(bundle, ask);
    if ('problem' in prompt) return setProblem(prompt.problem);
    if (consented(consentKey)) return void send(ask);
    setPending({ ask, prompt });
  };
  const view = (
    <>
      <Dialog open={help} title={ai.where === 'hosted' ? 'Open a local CodeDNA session' : 'Set up the AI helper'} onClose={() => setHelp(false)}>
        <HowToTurnOn ai={ai} />
        <div className="mt-5 flex justify-end">
          <button type="button" onClick={() => setHelp(false)} className={cn('min-h-[44px] rounded-xl border border-line px-4 text-[14px] font-medium text-ink', focus)}>
            Close
          </button>
        </div>
      </Dialog>
      <Dialog open={!!pending} title="Send this to the AI helper?" onClose={() => setPending(undefined)}>
        {pending ? (
          <Consent
            prompt={pending.prompt}
            {...(ai.model ? { model: ai.model } : {})}
            {...(ai.provider ? { provider: ai.provider } : {})}
            onCancel={() => setPending(undefined)}
            onSend={(remember) => {
              if (remember)
                try {
                  window.sessionStorage.setItem(consentKey, '1');
                } catch {
                  // Asks again next time.
                }
              const { ask } = pending;
              setPending(undefined);
              void send(ask);
            }}
          />
        ) : null}
      </Dialog>
      {busy ? (
        <p className="mt-3 flex items-center gap-2 text-[13.5px] text-muted" aria-live="polite">
          <span className="h-2 w-2 rounded-full bg-accent motion-safe:animate-pulse" aria-hidden="true" /> Asking the AI helper…
        </p>
      ) : null}
      {problem ? (
        <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-[13.5px] text-ink" role="status">
          {problem}
        </p>
      ) : null}
      {answer ? <Answer result={answer} onClose={() => setAnswer(undefined)} /> : null}
    </>
  );
  return { ai, start, busy, view };
}

/** One "ask the AI" button with its consent, answer and problems below it. */
export function AiAskButton({ label, makeAsk, className, discoverable = false }: { label: string; makeAsk: () => AiAsk; className?: string; discoverable?: boolean }) {
  const { ai, start, busy, view } = useAiAsk();
  if (!ai.on && !discoverable) return null;
  return (
    <div className={className}>
      <button type="button" className={button} disabled={busy || ai.where === 'checking'} onClick={() => start(makeAsk())}>
        <Icon name="star" className="h-4 w-4" /> {label}
      </button>
      {view}
    </div>
  );
}

/** "Explain it back": the learner describes the feature, and the AI helper gives feedback. */
export function ExplainBack({ feature }: { feature: Feature }) {
  const { ai, start, busy, view } = useAiAsk();
  const [text, setText] = useState('');
  const id = useId();
  if (!ai.on) return null;
  return (
    <div className="rounded-xl border border-line glass p-5 shadow-card">
      <label htmlFor={id} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
        <Icon name="star" className="h-4 w-4 text-accent" /> Explain it back
      </label>
      <p className="mt-1 text-[13.5px] text-muted">{`In your own words: what happens when someone uses “${feature.title}”? The AI helper tells you what you got right and what you missed.`}</p>
      <textarea
        id={id}
        value={text}
        maxLength={AI_MAX_TEXT}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        placeholder="When you press the button, the browser…"
        className={cn('mt-3 w-full rounded-xl border border-line bg-bg/40 p-3 text-[14.5px] leading-relaxed text-ink placeholder:text-muted/70', focus)}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[12px] tabular-nums text-muted">{`${text.length} / ${AI_MAX_TEXT}`}</span>
        <button type="button" className={button} disabled={busy || !text.trim()} onClick={() => start({ kind: 'explain-back', featureId: feature.id, text })}>
          Get feedback
        </button>
      </div>
      {view}
    </div>
  );
}

/** The switch for the helper, with where it stands. Off by default. */
export function AiSettings() {
  const { ai, bundle } = useRepo();
  const id = useId();
  const state =
    ai.where === 'ready'
      ? `Ready ${bundle.source === 'local' ? 'on this computer' : 'on this site'}${ai.model ? ` (${ai.provider ? `${ai.provider}, ` : ''}${ai.model})` : ''}. Review the traced facts before sending your first request.`
      : ai.where === 'checking'
        ? 'Checking…'
        : ai.where === 'hosted'
          ? 'Open a local copy of this project with the CodeDNA CLI to use these tools.'
          : (ai.reason ?? 'Needs ANTHROPIC_API_KEY or GEMINI_API_KEY when you run “codedna”.');
  return (
    <div className="rounded-xl border border-line glass p-5 shadow-card">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id={id} className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Icon name="star" className="h-4 w-4 text-accent" /> More AI teaching tools
          </p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-muted">Show step explanations, feedback when you explain a flow back, and questions about individual lines. {state}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={ai.on}
          aria-labelledby={id}
          onClick={() => ai.setOn(!ai.on)}
          className={cn('relative mt-1 h-7 w-12 shrink-0 rounded-full transition-colors', ai.on ? 'bg-accent' : 'bg-line', focus)}
        >
          <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-surface shadow-card transition-transform', ai.on ? 'translate-x-[22px]' : 'translate-x-0.5')} aria-hidden="true" />
        </button>
      </div>
      {ai.on && ai.where !== 'ready' && ai.where !== 'checking' ? <HowToTurnOn ai={ai} /> : null}
    </div>
  );
}
