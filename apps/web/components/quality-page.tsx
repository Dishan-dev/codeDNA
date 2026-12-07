'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import type { Feature } from '@codedna/shared';
import { pageText } from '@/lib/flows';
import { buildNetwork, stationsAt } from '@/lib/network';
import { SEVERITY_ORDER, scanQuality, type Finding, type Severity } from '@/lib/quality';
import { cn } from '@/lib/utils';
import { FindingCard, SEVERITY } from './finding-card';
import { QaResults, RunQaHelp } from './qa-results';
import { StationInfo } from './network-panel';
import { useRepo } from './repo-shell';
import { TransitMap, type Lens } from './transit-map';
import { Card, PageHeader, focus } from './ui';

const TRIED_KEY = (id: string) => `codedna:qa-tried:${id}`;
type Tab = 'findings' | 'edge' | 'runs';

/**
 * Quality: a QA scan read from the code. Findings say where a flow is risky; edge cases say what
 * to try, made from the real conditions on each flow, and tick off as you test them.
 */
export function QualityPage() {
  const { bundle, base, qa } = useRepo();
  const report = useMemo(() => scanQuality(bundle), [bundle]);
  const byId = useMemo(() => new Map<string, Feature>(bundle.features.map((feature) => [feature.id, feature])), [bundle.features]);
  const runs = qa.report ? qa.report.suites.reduce((sum, suite) => sum + suite.checks.length, 0) : 0;
  const [tab, setTab] = useState<Tab>('findings');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [tried, setTried] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TRIED_KEY(bundle.id));
      if (saved) setTried(new Set(JSON.parse(saved) as string[]));
    } catch {
      // Storage may be blocked; ticks then last for this visit.
    }
  }, [bundle.id]);
  const toggle = (key: string) =>
    setTried((now) => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(TRIED_KEY(bundle.id), JSON.stringify([...next]));
      } catch {
        // Keeping the ticks is only a convenience.
      }
      return next;
    });
  const totalCases = [...report.edgeCases.values()].reduce((sum, cases) => sum + cases.length, 0);
  const triedCount = [...report.edgeCases].reduce((sum, [id, cases]) => sum + cases.filter((item) => tried.has(`${id}|${item}`)).length, 0);
  const findings = report.findings.filter((finding) => severity === 'all' || finding.severity === severity);
  const storyHref = (id: string) => (bundle.slugs[id] ? `${base}/flow/${bundle.slugs[id]}` : undefined);
  const network = useMemo(() => buildNetwork(bundle), [bundle]);
  const [station, setStation] = useState<string>();
  // Each finding pinned to the station of the file it points at.
  const pinned = useMemo(() => {
    const map = new Map<string, Finding[]>();
    for (const finding of findings) for (const item of stationsAt(network, finding.where)) map.set(item.id, [...(map.get(item.id) ?? []), finding]);
    return map;
  }, [findings, network]);
  const lens: Lens = useMemo(() => ({ kind: 'quality', findings: pinned }), [pinned]);
  const loose = findings.filter((finding) => !stationsAt(network, finding.where).length).length;
  const selected = station ? network.stations.find((item) => item.id === station) : undefined;
  const shown = selected ? (pinned.get(selected.id) ?? []) : findings;

  return (
    <>
      <PageHeader eyebrow={<span className="text-[12px] font-semibold uppercase tracking-wider text-accent">Deliver</span>} title="Quality">
        Where flows are risky and the edge cases worth trying, read from the code — and, when you run the QA agent on your computer, what your tests and a real browser found.
      </PageHeader>

      <section aria-labelledby="risk-map-heading" className="mt-8">
        <h2 id="risk-map-heading" className="text-[22px] font-extrabold tracking-tight text-ink">
          Where to look
        </h2>
        <p className="mt-1 max-w-3xl text-[14px] text-muted">
          {`${report.findings.length} finding${report.findings.length === 1 ? '' : 's'} across ${report.scanned} flow${report.scanned === 1 ? '' : 's'}, pinned to the file each one is about. Pick a station to see its findings.`}
          {loose ? ` ${loose} ${loose === 1 ? 'isn’t' : 'aren’t'} tied to one file and ${loose === 1 ? 'is' : 'are'} only in the list.` : ''}
        </p>
        <div className="mt-4">
          <TransitMap
            network={network}
            label="Findings on the map of the app"
            lens={lens}
            selected={station}
            onSelect={(id) => {
              setStation(id === station ? undefined : id);
              setTab('findings');
            }}
            height={Math.min(640, Math.max(340, network.height * 0.66 + 56))}
            toolbar={
              <div role="group" aria-label="Risk level" className="inline-flex flex-wrap rounded-lg border border-line bg-surface p-0.5">
                {(['all', ...SEVERITY_ORDER] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={severity === level}
                    onClick={() => {
                      setSeverity(level);
                      setTab('findings');
                    }}
                    className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-bold', severity === level ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink', focus)}
                  >
                    {level === 'all' ? null : <span className={cn('h-2 w-2 rounded-full', SEVERITY[level].dot)} aria-hidden="true" />}
                    {level === 'all' ? `All · ${report.findings.length}` : `${SEVERITY[level].label} · ${report.counts[level]}`}
                  </button>
                ))}
              </div>
            }
          />
        </div>
      </section>

      <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div role="tablist" aria-label="Quality views" className="inline-flex gap-1 rounded-lg border border-line bg-surface p-0.5">
            {(
              [
                ['findings', `Findings · ${report.findings.length}`],
                ['edge', `Edge cases · ${triedCount}/${totalCases} tried`],
                ['runs', qa.report ? `Test runs · ${runs}` : 'Test runs'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                aria-controls="quality-panel"
                onClick={() => setTab(id)}
                className={cn('h-9 rounded-md px-4 text-[14px] font-bold', tab === id ? 'bg-surface-2 text-ink shadow-[inset_0_-3px_0_rgb(var(--color-accent))]' : 'text-muted hover:text-ink', focus)}
              >
                {label}
              </button>
            ))}
          </div>

          <div id="quality-panel" role="tabpanel" className="mt-4">
            {tab === 'runs' ? (
              <QaResults qa={qa} />
            ) : tab === 'findings' ? (
              shown.length ? (
                <>
                {selected ? (
                  <div className="mb-3 rounded-xl border border-line bg-surface p-4">
                    <StationInfo network={network} station={selected} />
                    <button type="button" onClick={() => setStation(undefined)} className={cn('mt-3 text-[13px] font-semibold text-accent hover:underline', focus)}>
                      Show every finding
                    </button>
                  </div>
                ) : null}
                <ul className="space-y-2.5">
                  {shown.map((finding) => {
                    const feature = finding.featureId ? byId.get(finding.featureId) : undefined;
                    const href = finding.featureId ? storyHref(finding.featureId) : undefined;
                    const cases = finding.featureId ? (report.edgeCases.get(finding.featureId) ?? []) : [];
                    return (
                      <FindingCard key={finding.id} finding={finding} context={feature ? pageText(feature) : undefined}>
                          {href ? (
                            <Link href={href} className={cn('font-medium text-accent hover:underline', focus)}>
                              See the flow →
                            </Link>
                          ) : null}
                          {cases.length ? (
                            <button type="button" onClick={() => setTab('edge')} className={cn('font-medium text-accent hover:underline', focus)}>
                              {`${cases.length} edge case${cases.length === 1 ? '' : 's'} to try`}
                            </button>
                          ) : null}
                      </FindingCard>
                    );
                  })}
                </ul>
                </>
              ) : (
                <Card className="p-6 text-[14px] text-muted">{selected ? `Nothing stood out in ${selected.label.toLowerCase()} at this level. ` : ''}No findings at this level. That means nothing stood out when reading the code, not that it’s tested.</Card>
              )
            ) : totalCases ? (
              <ul className="space-y-3">
                {[...report.edgeCases].map(([id, cases]) => {
                  const feature = byId.get(id);
                  if (!feature) return null;
                  const done = cases.filter((item) => tried.has(`${id}|${item}`)).length;
                  return (
                    <li key={id} className="rounded-xl border border-line bg-surface p-4 sm:p-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-[16px] font-semibold text-ink">{feature.title}</h3>
                        <span className="text-[12.5px] tabular-nums text-muted">{`${done} of ${cases.length} tried`}</span>
                      </div>
                      {pageText(feature) ? <p className="text-[13px] text-muted">{pageText(feature)}</p> : null}
                      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                        {cases.map((item) => {
                          const key = `${id}|${item}`;
                          const checked = tried.has(key);
                          return (
                            <li key={item}>
                              <label
                                className={cn(
                                  'flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13.5px] transition-colors',
                                  checked ? 'border-success/40 bg-success-soft/50 text-ink' : 'border-line hover:border-accent/40',
                                )}
                              >
                                <input type="checkbox" checked={checked} onChange={() => toggle(key)} className="h-4 w-4 shrink-0 accent-[rgb(var(--color-success))]" />
                                <span className={checked ? 'line-through decoration-muted' : ''}>{item}</span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Card className="p-6 text-[14px] text-muted">No edge cases yet: the flows here don’t have conditions CodeDNA can turn into clear things to try.</Card>
            )}
          </div>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-8 xl:self-start">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Icon name="code" className="h-4 w-4 text-accent" /> How this scan works
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              Every finding and edge case is read from the code CodeDNA traced: missing sign-in or data checks, requests with no error handling, and the conditions each flow tests. It doesn’t run the app, so a finding is
              a place to look, not a proven bug.
            </p>
          </Card>
          {tab === 'runs' && !qa.report ? null : (
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                <Icon name="terminal" className="h-4 w-4 text-accent" /> The QA agent
              </h2>
              <div className="mt-3">
                <RunQaHelp compact />
              </div>
              {qa.report ? (
                <button type="button" onClick={() => setTab('runs')} className={cn('mt-3 text-[13px] font-medium text-accent hover:underline', focus)}>
                  See the last run →
                </button>
              ) : null}
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
