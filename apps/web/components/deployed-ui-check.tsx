'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Icon, buttonClass } from '@codedna/learn-ui';
import { qaDeployedTargetOf } from '@codedna/shared';
import { JSON_LINES, readJsonLines } from '@/lib/json-lines';
import type { DeployedUiReport, UiPageCheck, UiRunEvent } from '@/lib/server/deployed-ui';
import { Card, focus } from './ui';

const statusLabel: Record<UiPageCheck['status'], string> = { passed: 'Passed', warning: 'Page only', failed: 'Failed' };
const statusStyle: Record<UiPageCheck['status'], string> = { passed: 'text-success', warning: 'text-warning', failed: 'text-danger' };
type Verification = { path: string; token: string };
type UiResponse = DeployedUiReport | { verification: Verification } | { verified: true } | { error: string };

export function DeployedUiCheck() {
  const id = useId();
  const active = useRef<AbortController | null>(null);
  const [url, setUrl] = useState('');
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [pages, setPages] = useState<UiPageCheck[]>([]);
  const [activity, setActivity] = useState<{ message: string; path?: string }>();
  const [verification, setVerification] = useState<Verification>();
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/testing/ui', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => setEnabled(response.ok && (await response.json()).enabled === true))
      .catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, []);

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || active.current) return;
    const target = qaDeployedTargetOf(url);
    if ('problem' in target) return setError(target.problem);
    const controller = new AbortController();
    active.current = controller;
    setError(undefined);
    setPages([]);
    setActivity(verification ? undefined : { message: 'Preparing browser check' });
    setVerified(false);
    setBusy(true);
    try {
      const response = await fetch('/api/testing/ui', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: JSON_LINES },
        body: JSON.stringify({ url: target.url, ...(verification ? { action: 'verify' } : {}) }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(47_000)]),
      });
      if (response.ok && response.headers.get('content-type')?.startsWith(JSON_LINES)) {
        for await (const update of readJsonLines<UiRunEvent>(response)) {
          if (update.type === 'activity') setActivity(update);
          else if (update.type === 'page') {
            setPages((previous) => [...previous, update.check]);
            setActivity({ message: 'Finished page', path: update.check.path });
          } else if (update.type === 'done') {
            setPages(update.report.pages);
            return;
          } else if (update.type === 'error') {
            setError(update.error);
            return;
          }
        }
        throw new Error('The browser check ended before sending a report.');
      }
      const value = await response.json() as UiResponse;
      if ('verification' in value) setVerification(value.verification);
      else if ('error' in value) setError(typeof value.error === 'string' ? value.error : 'The check couldn’t finish. Try again in a moment.');
      else if ('verified' in value) {
        setVerification(undefined);
        setVerified(true);
      } else if (response.ok && 'pages' in value) setPages(value.pages);
      else throw new Error('Invalid response');
    } catch {
      if (!controller.signal.aborted) setError('The check couldn’t finish. Try again in a moment.');
    } finally {
      active.current = null;
      setActivity(undefined);
      setBusy(false);
    }
  }

  const buttonLabel = verification ? (busy ? 'Verifying…' : 'Verify site') : (busy ? 'Checking…' : 'Check site');

  return (
    <Card className="p-5 sm:p-6">
      <form onSubmit={run} noValidate>
        <label htmlFor={id} className="text-sm font-semibold text-ink">Deployed site URL</label>
        <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
          <input id={id} type="url" inputMode="url" value={url} maxLength={2048} spellCheck={false} disabled={enabled === undefined || busy} onChange={(event) => {
            setUrl(event.target.value);
            setError(undefined);
            setPages([]);
            setVerification(undefined);
            setVerified(false);
          }} placeholder="https://my-app.vercel.app" className={`min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-sm text-ink ${focus}`} />
          <button type="submit" disabled={enabled !== true || !url.trim() || busy} className={buttonClass('primary')}>
            <Icon name="play" className="h-4 w-4" /> {buttonLabel}
          </button>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-muted">Playwright follows links and checks disclosure buttons and form fields across up to three public pages. Forms stay unsubmitted.</p>
        {enabled === false ? <p role="status" className="mt-3 text-sm text-warning">The hosted browser runner isn’t configured.</p> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      </form>
      {verification ? (
        <section aria-label="Verify your site" className="mt-5 border-t border-line pt-4">
          <h2 className="text-sm font-semibold text-ink">Verify your site</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">Publish the file at <code className="break-all text-ink">{verification.path}</code> on your site, then select <strong>Verify site</strong>. In Next.js, put the file in <code className="text-ink">public/.well-known/</code> and redeploy your site.</p>
          <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${verification.token}\n`)}`} download="codedna-verify.txt" className={`mt-2 inline-block rounded text-sm text-accent hover:underline ${focus}`}>Download verification file</a>
        </section>
      ) : null}
      {verified ? <p role="status" className="mt-3 text-sm text-success">Site verified. Select Check site to start.</p> : null}
      {activity || pages.length ? (
        <section aria-label="UI check results" className="mt-5 border-t border-line pt-4">
          <h2 className="text-sm font-semibold text-ink">{busy ? 'Live browser checks' : 'Results'}</h2>
          {activity ? <p role="status" className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" />
            <span>{activity.message}</span>
            {activity.path ? <code className="break-all text-ink">{activity.path}</code> : null}
          </p> : null}
          <ul className="mt-2 divide-y divide-line">
            {pages.map((page) => (
              <li key={page.path} className="py-2.5 text-sm">
                <span className="break-all font-mono text-ink">{page.path}</span> <span className={`ml-2 text-xs font-semibold ${statusStyle[page.status]}`}>{statusLabel[page.status]}</span>
                {page.httpStatus ? <span className="ml-2 text-xs text-muted">HTTP {page.httpStatus}</span> : null}
                {page.interactions?.length ? (
                  <ul className="mt-1 space-y-0.5 text-[13px] text-muted">
                    {page.interactions.map((check) => (
                      <li key={check.label}><span className="font-medium text-ink">{check.control ? `“${check.control}”` : check.label}</span> · {check.status === 'skipped' ? 'Skipped. ' : ''}{check.detail}</li>
                    ))}
                  </ul>
                ) : <p className="mt-1 text-[13px] text-muted">{page.detail}</p>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="mt-4 text-[13px] text-muted">
        For a local checkout, use <Link href="/docs#testing" className={`rounded text-accent hover:underline ${focus}`}>CodeDNA in VS Code or the CLI</Link>.
      </p>
    </Card>
  );
}
