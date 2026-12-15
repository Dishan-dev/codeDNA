'use client';

import Link from 'next/link';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Icon, buttonClass } from '@codedna/learn-ui';
import { qaDeployedTargetOf } from '@codedna/shared';
import type { DeployedUiReport, UiPageCheck } from '@/lib/server/deployed-ui';
import { Card, focus } from './ui';

const statusLabel: Record<UiPageCheck['status'], string> = { passed: 'Checked', warning: 'Review', failed: 'Couldn’t check' };
const statusStyle: Record<UiPageCheck['status'], string> = { passed: 'text-success', warning: 'text-warning', failed: 'text-danger' };

export function DeployedUiCheck() {
  const id = useId();
  const [url, setUrl] = useState('');
  const [enabled, setEnabled] = useState<boolean>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const [report, setReport] = useState<DeployedUiReport>();

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/testing/ui', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => setEnabled(response.ok && (await response.json()).enabled === true))
      .catch(() => { if (!controller.signal.aborted) setEnabled(false); });
    return () => controller.abort();
  }, []);

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || running) return;
    const target = qaDeployedTargetOf(url);
    if ('problem' in target) return setError(target.problem);
    setError(undefined);
    setReport(undefined);
    setRunning(true);
    try {
      const response = await fetch('/api/testing/ui', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: target.url }),
        signal: AbortSignal.timeout(32_000),
      });
      const value = await response.json() as DeployedUiReport | { error: string };
      if ('error' in value) setError(value.error);
      else if (response.ok) setReport(value);
      else throw new Error('Invalid response');
    } catch {
      setError('The check couldn’t finish. Try again in a moment.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <form onSubmit={run} noValidate>
        <label htmlFor={id} className="text-sm font-semibold text-ink">Deployed site URL</label>
        <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
          <input id={id} type="url" inputMode="url" value={url} maxLength={2048} spellCheck={false} disabled={enabled === undefined || running} onChange={(event) => { setUrl(event.target.value); setError(undefined); }} placeholder="https://my-app.vercel.app" className={`min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-sm text-ink ${focus}`} />
          <button type="submit" disabled={enabled !== true || !url.trim() || running} className={buttonClass('primary')}>
            <Icon name="play" className="h-4 w-4" /> {running ? 'Checking…' : 'Check site'}
          </button>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-muted">Checks up to three pages, navigation, visible buttons and form fields. Forms stay unsubmitted.</p>
        {enabled === false ? <p role="status" className="mt-3 text-sm text-warning">Deployed-site checks are unavailable on this CodeDNA deployment.</p> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      </form>
      {report ? (
        <section aria-label="UI check results" className="mt-5 border-t border-line pt-4" aria-live="polite">
          <h2 className="break-all text-sm font-semibold text-ink">{report.url}</h2>
          <ul className="mt-2 divide-y divide-line">
            {report.pages.map((page) => (
              <li key={page.path} className="py-2.5 text-sm">
                <span className="break-all font-mono text-ink">{page.path}</span> <span className={`ml-2 text-xs font-semibold ${statusStyle[page.status]}`}>{statusLabel[page.status]}</span>
                <p className="mt-1 text-[13px] text-muted">{page.detail}</p>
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
