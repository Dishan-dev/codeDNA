'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@codedna/learn-ui';
import { QA_OWNER_LINE, QA_OWNER_PATH, qaStatusOf, qaTargetOf, type QaLiveRun, type QaMode, type QaTarget } from '@codedna/shared';
import { saveAppUrl, savedAppUrl, type LiveQa } from '@/lib/qa-live';
import { cn } from '@/lib/utils';
import { Command } from './qa-results';
import { useRepo } from './repo-shell';
import { Card, focus } from './ui';

const button = (tone: 'primary' | 'secondary' | 'danger') =>
  cn(
    'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl px-4 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    tone === 'primary' && 'bg-accent text-on-accent shadow-card hover:bg-accent/90',
    tone === 'secondary' && 'border border-line bg-surface text-ink hover:border-accent/50',
    tone === 'danger' && 'border border-danger/40 bg-danger-soft text-danger hover:border-danger',
    focus,
  );
const label = 'text-[12px] font-semibold uppercase tracking-wider text-muted';

/** What the page needs to start a run: the app's address and how far to go. */
export interface RunSettings {
  url: string;
  setUrl: (url: string) => void;
  target: QaTarget;
  mode: QaMode;
  setMode: (mode: QaMode) => void;
}

export function useRunSettings(): RunSettings {
  const { bundle } = useRepo();
  const initialUrl = bundle.source === 'local' ? 'http://localhost:3000' : '';
  const [url, setUrlState] = useState(initialUrl);
  const [mode, setMode] = useState<QaMode>('look');
  useEffect(() => {
    setUrlState(savedAppUrl(bundle.id) ?? initialUrl);
  }, [bundle.id, initialUrl]);
  return {
    url,
    setUrl: (next) => {
      setUrlState(next);
      saveAppUrl(bundle.id, next);
    },
    target: qaTargetOf(url),
    mode,
    setMode,
  };
}

/** Why a Test button is greyed out, in a few words, or undefined when it can run. */
export function whyNoRun(running: boolean, target: QaTarget): string | undefined {
  if (running) return 'A test is already running.';
  if ('problem' in target) return 'Fix the app’s address in “Test in a browser” first.';
  return undefined;
}

/** Asked before a full run: it sends test data to the app. A real modal, so focus stays in it. */
export function ConfirmSend({ open, url, deployed, onCancel, onConfirm }: { open: boolean; url: string; deployed: boolean; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal?.();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={onCancel} className="w-[min(92vw,520px)] rounded-xl border border-line glass p-0 text-ink shadow-lift backdrop:bg-black/40">
      <div className="p-6">
        <h2 id={titleId} className="flex items-center gap-2 text-[18px] font-semibold">
          <Icon name="logic" className="h-5 w-5 text-warning" /> Send test data to {url}?
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] leading-relaxed text-muted">
          <li>Forms are filled in and sent: properly, empty, with wrong formats, very long text, emoji, and pressed twice. That can add records to the app.</li>
          <li>Only made-up test data is typed — never real names, emails or cards.</li>
          <li>Deleting, paying, transferring and signing out are always skipped.</li>
          <li>{deployed ? 'This is a deployed site: use a test or preview copy, never the live one your users rely on.' : 'Use a test copy of your app with a test database.'}</li>
        </ul>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" className={button('secondary')} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={button('primary')} onClick={onConfirm}>
            Yes, send test data
          </button>
        </div>
      </div>
    </dialog>
  );
}

function ModeChoice({ settings }: { settings: RunSettings }) {
  const name = useId();
  const options: [QaMode, string, string][] = [
    ['look', 'Look only', 'Checks pages, links and visible controls.'],
    ['full', 'Full test', 'Also fills in forms with test data and presses their buttons, case by case.'],
  ];
  return (
    <fieldset>
      <legend className={label}>How far to go</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {options.map(([value, title, text]) => (
          <label key={value} className={cn('flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors', settings.mode === value ? 'border-accent bg-accent-soft/50' : 'border-line bg-surface hover:border-accent/40')}>
            <input type="radio" name={name} value={value} checked={settings.mode === value} onChange={() => settings.setMode(value)} className="mt-1 accent-[rgb(var(--color-accent))]" />
            <span>
              <span className="block text-[14px] font-medium text-ink">{title}</span>
              <span className="block text-[12.5px] leading-snug text-muted">{text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function AddressField({ settings, hint, hosted = false }: { settings: RunSettings; hint?: ReactNode; hosted?: boolean }) {
  const id = useId();
  const problem = settings.url.trim() && 'problem' in settings.target ? settings.target.problem : undefined;
  return (
    <div>
      <label htmlFor={id} className={label}>
        {hosted ? 'Deployed site URL' : 'Your app’s address'}
      </label>
      <input
        id={id}
        type="url"
        inputMode="url"
        spellCheck={false}
        value={settings.url}
        onChange={(event) => settings.setUrl(event.target.value)}
        placeholder={hosted ? 'https://my-app.vercel.app' : 'http://localhost:3000'}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-hint`}
        className={cn('mt-2 h-11 w-full rounded-xl border glass px-3 font-mono text-[14px] text-ink placeholder:text-muted/70', problem ? 'border-danger' : 'border-line', focus)}
      />
      <p id={`${id}-hint`} className={cn('mt-1.5 text-[12.5px]', problem ? 'text-danger' : 'text-muted')}>
        {problem ?? hint}
      </p>
    </div>
  );
}

/** What to set up so a deployed site agrees to a full test. */
function OwnerFile({ origin }: { origin?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-3.5 text-[13px] leading-relaxed text-muted">
      <p>
        A full test of a deployed site needs its owner’s agreement. Publish <code className="font-mono text-ink">{`${origin ?? ''}${QA_OWNER_PATH}`}</code> with this line (in Next.js, save it as <code className="font-mono text-ink">{`public${QA_OWNER_PATH}`}</code>):
      </p>
      <div className="mt-2">
        <Command text={QA_OWNER_LINE} />
      </div>
      <p className="mt-2">Only on a test or preview copy. Without it, CodeDNA only looks.</p>
    </div>
  );
}

export function LoadQaReport() {
  const { qa } = useRepo();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button('secondary')} onClick={() => input.current?.click()}>
        <Icon name="book" className="h-4 w-4" /> Load a report
      </button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        tabIndex={-1}
        aria-label="QA report file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) setProblem(await qa.loadFile(file));
        }}
      />
      <span className={cn('text-[12.5px]', problem ? 'text-danger' : 'text-muted')} role={problem ? 'alert' : undefined}>
        {problem ?? 'qa-report.json, from your project’s .codedna folder or a CI run.'}
      </span>
    </div>
  );
}

export function QaRunPanel({ live, settings, onRun, runLabel = 'Test all flows', nameOf }: { live: LiveQa; settings: RunSettings; onRun: () => void; runLabel?: string; nameOf?: (run: QaLiveRun) => string | undefined }) {
  const { bundle } = useRepo();
  const deployed = 'kind' in settings.target && settings.target.kind === 'deployed';
  const run = live.run;
  const done = run && run.state !== 'idle' && run.state !== 'running' ? run : undefined;
  const titles = new Map(bundle.features.map((feature) => [feature.id, feature.title]));

  if (live.available)
    return (
      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold text-ink">
              <Icon name="play" className="h-4 w-4 text-accent" /> Test in a browser
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">Runs on this computer, in a hidden browser. Pick one below to test just that one.</p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <AddressField settings={settings} hint={deployed ? 'A deployed site: looking is always fine; a full test needs its ownership file.' : 'Start your app first, then test it here.'} />
          <ModeChoice settings={settings} />
        </div>
        {settings.mode === 'full' && deployed ? (
          <div className="mt-4">
            <OwnerFile {...('origin' in settings.target ? { origin: settings.target.origin } : {})} />
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {live.running ? (
            <button type="button" className={button('danger')} onClick={live.stop}>
              Stop
            </button>
          ) : (
            <button type="button" className={button('primary')} disabled={'problem' in settings.target} onClick={() => onRun()}>
              <Icon name="play" className="h-4 w-4" /> {runLabel}
            </button>
          )}
          <p className="min-w-0 flex-1 text-[13px] text-muted" role="status" aria-live="polite">
            {live.running && run
              ? `Testing${run.current ? ` ${nameOf?.(run) ?? (run.current.featureId ? titles.get(run.current.featureId) : undefined) ?? 'a flow'}` : ''}… ${run.checks.length} ${run.kind === 'journeys' ? 'journey' : 'check'}${run.checks.length === 1 ? '' : 's'} done.`
              : done
                ? done.state === 'failed'
                  ? ''
                  : `${done.state === 'stopped' ? 'Stopped' : 'Finished'}: ${done.checks.filter((check) => qaStatusOf(check) === 'failed').length} broke, ${done.checks.filter((check) => qaStatusOf(check) === 'flaky').length} flaky, ${done.checks.filter((check) => qaStatusOf(check) === 'warning').length} to look at, ${done.checks.filter((check) => check.status === 'passed').length} passed.`
                : null}
          </p>
        </div>
        {done?.state === 'failed' && done.error ? (
          <p className="mt-3 rounded-xl border border-danger/40 bg-danger-soft/40 p-3 text-[13px] text-danger" role="alert">
            {done.error}
          </p>
        ) : null}
      </Card>
    );

  return null;
}
