'use client';
import { useMemo, useState } from 'react';
import { CONFIDENCE_LABELS, CONFIDENCE_ORDER, type Confidence } from '@codedna/shared';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { Card, PageHeader, focus } from './ui';

const SEVERITY = { error: 'bg-danger-soft text-danger', warning: 'bg-warning-soft text-warning', info: 'bg-surface-2 text-muted' } as const;
const th = 'px-3 py-2 text-left text-[12px] font-semibold uppercase tracking-wider text-muted';
const td = 'px-3 py-2 align-top text-[13px] text-ink';

/**
 * The Developer view: what the analysis saw, raw. Files, diagnostics, limits, and every traced
 * feature with its ids and confidence, plus the whole bundle as JSON. For advanced users.
 */
export function DeveloperView() {
  const { bundle } = useRepo();
  const [filter, setFilter] = useState('');
  const used = useMemo(() => new Set(bundle.features.flatMap((feature) => [feature.entry.path, ...feature.steps.map((step) => step.code.path)])), [bundle.features]);
  const files = (bundle.files ?? []).filter((file) => !filter || file.path.toLowerCase().includes(filter.toLowerCase()));
  const diagnostics = bundle.diagnostics ?? [];
  const download = () => {
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${bundle.id}.codedna.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const stats: [string, string | number][] = [
    ['Files read', bundle.stats.files],
    ['Files skipped', bundle.stats.skippedFiles],
    ['Imports', bundle.stats.imports],
    ['Routes', bundle.stats.routes],
    ['Features', bundle.stats.features],
    ['Analysis time', `${(bundle.stats.durationMs / 1000).toFixed(1)} s`],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Developer view"
        eyebrow={<span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Advanced</span>}
        actions={
          <button type="button" onClick={download} className={cn('inline-flex min-h-[44px] items-center rounded-xl border border-line bg-surface px-4 text-[14px] font-medium text-ink shadow-card hover:border-accent/50', focus)}>
            Download the bundle (JSON)
          </button>
        }
      >
        {`The raw analysis behind the lessons: every file read, what went wrong while reading, and each traced feature with its ids. Schema ${bundle.schemaVersion}${bundle.revision ? ` · revision ${bundle.revision.slice(0, 12)}` : ''}.`}
      </PageHeader>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-3 shadow-card">
            <dt className="text-[12px] text-muted">{label}</dt>
            <dd className="mt-0.5 text-[20px] font-semibold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-ink">{`Framework: ${bundle.framework.label}`}</h2>
          <p className="mt-0.5 text-[13px] text-muted">{bundle.framework.support === 'full' ? 'Fully supported: lessons are built for it.' : 'Best effort: some flows may be missed.'}</p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13.5px] text-ink/90">
            {bundle.framework.evidence.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 className="font-semibold text-ink">Limits</h2>
          <p className="mt-0.5 text-[13px] text-muted">{bundle.partial ? 'A size, count or time limit was hit: some of the app wasn’t read.' : 'No limit was hit.'}</p>
          {bundle.limitations.length ? (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13.5px] text-ink/90">
              {bundle.limitations.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {bundle.otherLanguages?.length ? <p className="mt-2 text-[13px] text-muted">{`Not read (other languages): ${bundle.otherLanguages.map((item) => `${item.language} (${item.files})`).join(', ')}`}</p> : null}
        </Card>
      </div>

      <Card className="p-0 sm:p-0">
        <h2 className="px-5 pt-5 font-semibold text-ink">{`Diagnostics (${diagnostics.length})`}</h2>
        {diagnostics.length ? (
          <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Diagnostics">
            <table className="w-full min-w-[560px] border-t border-line">
              <thead>
                <tr>
                  <th className={th}>Level</th>
                  <th className={th}>Message</th>
                  <th className={th}>Where</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {diagnostics.map((item) => (
                  <tr key={item.id}>
                    <td className={td}>
                      <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-medium', SEVERITY[item.severity])}>{item.severity}</span>
                    </td>
                    <td className={td}>{item.message}</td>
                    <td className={cn(td, 'font-mono text-[12px] text-muted')}>{item.location ? `${item.location.path}:${item.location.start.line}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 pb-5 pt-1 text-[13.5px] text-muted">{bundle.diagnostics ? 'Nothing went wrong while reading.' : 'This bundle was made by an older CodeDNA and has no diagnostics. Analyse the app again to see them.'}</p>
        )}
      </Card>

      <Card className="p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
          <h2 className="font-semibold text-ink">{`Files (${bundle.files?.length ?? 0})`}</h2>
          <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter files" aria-label="Filter files" className={cn('h-9 w-56 rounded-lg border border-line bg-surface px-3 text-[13px] text-ink', focus)} />
        </div>
        {bundle.files ? (
          <div className="mt-3 max-h-[420px] overflow-auto" tabIndex={0} role="region" aria-label="Files">
            <table className="w-full min-w-[560px] border-t border-line">
              <thead className="sticky top-0 bg-surface">
                <tr>
                  <th className={th}>Path</th>
                  <th className={th}>Language</th>
                  <th className={th}>Lines</th>
                  <th className={th}>Directive</th>
                  <th className={th}>In a flow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {files.map((file) => (
                  <tr key={file.path}>
                    <td className={cn(td, 'break-all font-mono text-[12px]')}>{file.path}</td>
                    <td className={td}>{file.language}</td>
                    <td className={cn(td, 'tabular-nums')}>{file.lines}</td>
                    <td className={cn(td, 'font-mono text-[12px] text-muted')}>{file.directive ?? '—'}</td>
                    <td className={td}>{used.has(file.path) ? 'yes' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 pb-5 pt-1 text-[13.5px] text-muted">This bundle was made by an older CodeDNA and has no file list. Analyse the app again to see it.</p>
        )}
      </Card>

      <Card className="p-0 sm:p-0">
        <h2 className="px-5 pt-5 font-semibold text-ink">{`Features (${bundle.features.length})`}</h2>
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {bundle.features.map((feature) => {
            const counts = Object.fromEntries(CONFIDENCE_ORDER.map((tier) => [tier, feature.steps.filter((step) => step.confidence === tier).length])) as Record<Confidence, number>;
            return (
              <li key={feature.id} className="px-5 py-3">
                <details>
                  <summary className={cn('flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1', focus)}>
                    <span className="font-medium text-ink">{feature.title}</span>
                    <span className="font-mono text-[12px] text-muted">{feature.codeName ?? feature.entryKind}</span>
                    <span className="text-[12.5px] text-muted">{`${feature.steps.length} steps · ${feature.branches.length} branches · ${feature.rules?.length ?? 0} rules${feature.partial ? ' · partial' : ''}`}</span>
                    <span className="text-[12px] text-muted">{CONFIDENCE_ORDER.filter((tier) => counts[tier]).map((tier) => `${CONFIDENCE_LABELS[tier]} ${counts[tier]}`).join(' · ')}</span>
                  </summary>
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-[120px_minmax(0,1fr)]">
                    <dt className="text-muted">id</dt>
                    <dd className="break-all font-mono">{feature.id}</dd>
                    <dt className="text-muted">key</dt>
                    <dd className="break-all font-mono">{feature.key}</dd>
                    <dt className="text-muted">content hash</dt>
                    <dd className="font-mono">{feature.contentHash}</dd>
                    <dt className="text-muted">entry</dt>
                    <dd className="font-mono">{`${feature.entry.path}:${feature.entry.highlightLine}`}</dd>
                  </dl>
                  <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-line bg-code p-3 font-mono text-[11.5px] leading-5" tabIndex={0}>
                    {JSON.stringify(feature, null, 2)}
                  </pre>
                </details>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
