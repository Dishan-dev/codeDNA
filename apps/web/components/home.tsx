'use client';
import Link from 'next/link';
import { useMemo, useState, type CSSProperties } from 'react';
import { Icon } from '@codedna/learn-ui';
import type { Feature } from '@codedna/shared';
import { flowTrip } from '@/lib/flow-model';
import { buildNetwork, lineColors, needsOverview } from '@/lib/network';
import { isMain, pageText, partIcon, partsOf, uniqueFlows } from '@/lib/flows';
import { flowViews } from '@/lib/qa-flows';
import { useLiveQa } from '@/lib/qa-live';
import { scanQuality, SEVERITY_ORDER, type Finding } from '@/lib/quality';
import { cn } from '@/lib/utils';
import { findingsByFeature } from './finding-card';
import { HomeTest } from './home-test';
import { LineRoute, MapKey, StationInfo } from './network-panel';
import { LineBadge, TransitMap, type Lens, type MapScope } from './transit-map';
import { Glossed } from './glossary';
import { HEALTH, HealthLight, healthOf, type Health } from './health';
import { FlowSwitcher, FullScreenButton, MapStage, setFlowsFull } from './map-stage';
import { useRepo } from './repo-shell';
import { ButtonLink, Card, focus } from './ui';

export { HEALTH, HealthLight, healthOf, type Health } from './health';
const LINES: Lens = { kind: 'lines' };
const ORDER: Record<Health, number> = { broken: 0, flaky: 1, look: 2, testing: 3, works: 4, untested: 5 };


interface FlowItem {
  feature: Feature;
  count: number;
  health: Health;
  locked: boolean;
  /** What reading the code found on this flow (not a test result). */
  findings: Finding[];
}

/** One line in the directory: its badge, what it does, how it's doing, and the way in. */
function LineRow({ item, line, active, onFocus }: { item: FlowItem; line: { color: string; code: string } | undefined; active: boolean; onFocus: () => void }) {
  const { bundle, base } = useRepo();
  const { feature, health, locked, count, findings } = item;
  const worst = SEVERITY_ORDER.find((level) => findings.some((finding) => finding.severity === level));
  const unknown = feature.steps.filter((step) => step.confidence === 'gap').length;
  const where = pageText(feature);
  const files = new Set(feature.steps.map((step) => step.code.path)).size;
  return (
    <li className={cn('group relative flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3 pl-4 pr-2 last:border-0', health === 'broken' && 'bg-danger-soft/30')} style={line ? ({ '--line': line.color } as CSSProperties) : undefined}>
      <span className="absolute inset-y-2 left-0 w-[5px] rounded-full bg-[rgb(var(--line))]" aria-hidden="true" />
      {line ? <LineBadge line={line} /> : null}
      <div className="min-w-[200px] flex-1">
        <Link href={`${base}/flow/${bundle.slugs[feature.id]}`} className={cn('text-[16px] font-bold text-ink underline-offset-4 hover:underline', focus)}>
          {feature.title}
        </Link>
        <p className="flex flex-wrap items-center gap-x-3 text-[12.5px] text-muted">
          {where ? <span>{where}</span> : null}
          <span>{`${files} file${files === 1 ? '' : 's'}`}</span>
          {count > 1 ? <span>{`in ${count} places`}</span> : null}
          {unknown ? (
            <span className="inline-flex items-center gap-1" title="Decided while the app runs, so CodeDNA can’t follow it">
              <Icon name="unknown" className="h-3.5 w-3.5" />
              {`${unknown} unknown part${unknown === 1 ? '' : 's'}`}
            </span>
          ) : null}
          {locked ? (
            <span className="inline-flex items-center gap-1">
              <Icon name="lock" className="h-3.5 w-3.5" />
              Sign-in
            </span>
          ) : null}
        </p>
      </div>
      {findings.length ? (
        <span className={cn('inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12.5px] font-semibold', worst === 'high' ? 'border-danger/50 text-danger' : worst === 'medium' ? 'border-warning/50 text-warning' : 'border-line text-muted')}>
          <Icon name="check" className="h-3.5 w-3.5" />
          {`${findings.length} to check in the code`}
        </span>
      ) : null}
      <span className={cn('inline-flex w-[104px] items-center gap-2 text-[12.5px] font-semibold', HEALTH[health].text)}>
        <HealthLight health={health} />
        {HEALTH[health].label}
      </span>
      <button type="button" onClick={onFocus} aria-pressed={active} className={cn('rounded-md border px-2.5 py-1 text-[12.5px] font-semibold', active ? 'border-accent bg-accent text-on-accent' : 'border-line text-muted hover:border-accent/60 hover:text-ink', focus)}>
        {active ? 'Shown on the map' : 'Show on the map'}
      </button>
    </li>
  );
}

/**
 * Says plainly when the picture is incomplete: a limit was hit, the framework is only partly
 * understood, or some files are in languages CodeDNA doesn't read. Silent when all is well.
 */
function AnalysisNotice() {
  const { bundle, base } = useRepo();
  const lines = [
    bundle.partial ? 'The app is large, so CodeDNA stopped at a size or time limit: some files weren’t read, and some flows may be missing.' : undefined,
    bundle.framework.support === 'limited' ? `CodeDNA knows ${bundle.framework.label} only partly, so some flows may be missed or cut short.` : undefined,
    bundle.otherLanguages?.length ? `Files in ${bundle.otherLanguages.map((item) => item.language).join(', ')} weren’t read: CodeDNA reads TypeScript and JavaScript.` : undefined,
  ].filter((line): line is string => !!line);
  if (!lines.length) return null;
  return (
    <aside aria-label="What CodeDNA couldn’t read" className="mt-5 flex gap-3 rounded-lg border border-dashed border-line px-4 py-3 text-[14px] text-muted">
      <Icon name="unknown" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium text-ink">Part of this app is unknown to CodeDNA</p>
        <ul className="mt-1 space-y-0.5">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <Link href={`${base}/developer`} className={cn('mt-1.5 inline-block font-medium text-accent hover:underline', focus)}>
          See exactly what was skipped
        </Link>
      </div>
    </aside>
  );
}

/** Small details and links, folded: one line each, still one click from their trip. */
function SmallThings({ features }: { features: Feature[] }) {
  const { bundle, base } = useRepo();
  if (!features.length) return null;
  const unique = uniqueFlows(features);
  return (
    <details className="group mt-2 rounded-lg border border-dashed border-line">
      <summary className={cn('flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-xl px-3 text-[13.5px] text-muted hover:text-ink [&::-webkit-details-marker]:hidden', focus)}>
        <Icon name="next" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" />
        {`${unique.length} small thing${unique.length === 1 ? '' : 's'}: typing, links and the like`}
      </summary>
      <ul className="flex flex-wrap gap-2 px-3 pb-3">
        {unique.map(({ feature }) => (
          <li key={feature.id}>
            <Link href={`${base}/flow/${bundle.slugs[feature.id]}`} className={cn('inline-flex min-h-[32px] max-w-[300px] items-center rounded-md border border-line bg-surface-2 px-3 text-[13px] text-ink hover:border-accent/60', focus)}>
              <span className="truncate">{feature.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Home: "What does this app do, and is it OK?" The app in one sentence, a health line, and every
 * flow as a card grouped by part, broken ones first. One button tests the app.
 */
export function Home() {
  const { bundle, base, qa } = useRepo();
  const live = useLiveQa(bundle, qa.refresh);
  const views = useMemo(() => flowViews(bundle.features, qa.report, live.run), [bundle.features, qa.report, live.run]);
  const findings = useMemo(() => findingsByFeature(scanQuality(bundle).findings), [bundle]);
  const byId = useMemo(() => new Map(bundle.features.map((feature) => [feature.id, feature])), [bundle.features]);
  const parts = useMemo(
    () =>
      partsOf(bundle)
        .map((part) => {
          const features = part.featureIds.map((id) => byId.get(id)).filter((feature): feature is Feature => !!feature);
          const main: FlowItem[] = uniqueFlows(features.filter(isMain))
            .map(({ copies, count }) => {
              const healthFor = (feature: Feature) => healthOf(views.get(feature.id)?.state);
              const feature = copies.reduce((current, copy) => ORDER[healthFor(copy)] < ORDER[healthFor(current)] ? copy : current);
              return { feature, count, health: healthFor(feature), locked: flowTrip(feature).needsSignIn, findings: findings.get(feature.id) ?? [] };
            })
            .sort((a, b) => ORDER[a.health] - ORDER[b.health]);
          return { title: part.title, main, rest: features.filter((feature) => !isMain(feature)) };
        })
        .filter((part) => part.main.length || part.rest.length)
        .sort((a, b) => Math.min(...a.main.map((item) => ORDER[item.health]), 9) - Math.min(...b.main.map((item) => ORDER[item.health]), 9)),
    [bundle, byId, views, findings],
  );
  const all = parts.flatMap((part) => part.main);
  const network = useMemo(() => buildNetwork(bundle, qa.report), [bundle, qa.report]);
  const colors = useMemo(() => lineColors(bundle), [bundle]);
  const [station, setStation] = useState<string>();
  const [line, setLine] = useState<string>();
  const [full, setFull] = useState(false);
  const [mapScope, setMapScope] = useState<MapScope>(() => ({ kind: needsOverview(network.lines) ? 'overview' : 'all' }));
  const lineOf = (id: string) => network.lines.find((item) => item.feature.id === id);
  /** The network's line for a flow (repeats of a flow share one line). */
  const networkId = (id: string) => network.lines.find((item) => colors.get(item.feature.id) === colors.get(id))?.feature.id ?? id;
  const selectedStation = station ? network.stations.find((item) => item.id === station) : undefined;
  const count = (health: Health) => all.filter((item) => item.health === health).length;
  const health = [
    { health: 'works' as const, n: count('works'), text: 'work' },
    { health: 'broken' as const, n: count('broken'), text: 'broken' },
    { health: 'look' as const, n: count('look'), text: 'to look at' },
    { health: 'untested' as const, n: count('untested') + count('testing'), text: 'not tested' },
  ].filter((item) => item.n);
  const short = bundle.name.replace(/^.*\//, '');
  const transitMap = (fill: boolean) => (
    <TransitMap
      network={network}
      scope={mapScope}
      onScope={setMapScope}
      label={`Transit map of ${short}`}
      lens={LINES}
      selected={station}
      focusLine={line}
      onSelect={(id) => setStation(id === station ? undefined : id)}
      onLine={(id) => {
        setLine(id === line ? undefined : id);
        setStation(undefined);
      }}
      fill={fill}
      height={Math.min(720, Math.max(360, network.height * 0.7 + 56))}
      toolbar={
        <>
          {fill ? null : <FullScreenButton onClick={() => setFull(true)} />}
        </>
      }
    />
  );
  const panel = selectedStation ? (
    <StationInfo network={network} station={selectedStation} lineExtra={(item) => <HealthLight health={healthOf(views.get(item.feature.id)?.state)} />} />
  ) : line && lineOf(line) ? (
    <LineRoute network={network} line={lineOf(line)!} onStation={setStation} {...(full ? { onExplore: () => setFlowsFull(true) } : {})} />
  ) : (
    <MapKey />
  );

  return (
    <>
      <header className="border-b border-line pb-6">
        <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-muted">
          <span className="h-2 w-6 rounded-full bg-accent" aria-hidden="true" />
          {bundle.framework.label}
        </p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="min-w-0 max-w-3xl">
            <h1 className="text-[36px] font-extrabold leading-[1.05] tracking-tight text-ink sm:text-[46px]">{short}</h1>
            <p className="mt-3 text-[16px] leading-relaxed text-ink/80">
              <Glossed text={bundle.plan.summary.sentence} />
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]" aria-label="How the app is doing">
            <span className="font-bold text-ink">{`${all.length} flow${all.length === 1 ? '' : 's'}`}</span>
            {health.map((item) =>
              item.health === 'broken' ? (
                <Link key={item.health} href={`${base}/broken`} className={cn('inline-flex items-center gap-2 rounded text-danger underline-offset-4 hover:underline', focus)}>
                  <HealthLight health={item.health} />
                  <span>
                    <span className="font-bold tabular-nums">{item.n}</span> {item.text} — see what to fix
                  </span>
                </Link>
              ) : (
                <span key={item.health} className="inline-flex items-center gap-2 text-muted">
                  <HealthLight health={item.health} />
                  <span>
                    <span className="font-bold tabular-nums text-ink">{item.n}</span> {item.text}
                  </span>
                </span>
              ),
            )}
          </div>
        </div>
        <HomeTest live={live} />
      </header>
      <AnalysisNotice />

      {all.length === 0 ? (
        <Card className="mt-8 max-w-2xl">
          <h2 className="text-lg font-bold text-ink">No flows found</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-muted">
            {bundle.framework.support === 'limited'
              ? `CodeDNA didn’t find anything a person can do here. It reads Next.js apps best, and this one looks like ${bundle.framework.label}, so its buttons, forms and routes may not be recognised yet.`
              : 'CodeDNA didn’t find anything a person can do here, such as a button with a click handler, a form or an API route.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ButtonLink href={`${base}/code`} variant="secondary">
              Browse the code instead
            </ButtonLink>
            <ButtonLink href="/explore" variant="quiet">
              Try a starter app
            </ButtonLink>
          </div>
        </Card>
      ) : (
        <section aria-labelledby="network-heading" className="mt-8">
          <h2 id="network-heading" className="text-[22px] font-extrabold tracking-tight text-ink">
            The app as a map
          </h2>
          <p className="mt-1 max-w-3xl text-[14px] text-muted">Explore one part or flow at a time, or switch to all lines. Pick a station to see its file and the flows that use it.</p>
          {full ? (
            <MapStage
              label={`Transit map of ${short}, full screen`}
              onClose={() => setFull(false)}
              sidebar={
                <FlowSwitcher
                  heading="Lines"
                  current={line}
                  onPick={(feature) => {
                    const id = networkId(feature.id);
                    setLine(id === line ? undefined : id);
                    setStation(undefined);
                  }}
                />
              }
              title={
                <>
                  <h2 className="min-w-0 truncate text-[17px] font-extrabold text-ink">{`${short} as a map`}</h2>
                </>
              }
            >
              <div className="flex h-full min-h-0 flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="flex min-h-[55vh] min-w-0 flex-1 flex-col lg:min-h-0">{transitMap(true)}</div>
                <aside aria-label="On the map" className="min-h-0 min-w-0 overflow-y-auto rounded-xl border border-line glass p-4 max-lg:max-h-[40vh]">
                  {panel}
                </aside>
              </div>
            </MapStage>
          ) : (
            <div className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-w-0">{transitMap(false)}</div>
              <aside aria-label="On the map" className="min-w-0 rounded-xl border border-line glass p-4 xl:self-start">
                {panel}
              </aside>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="lines-heading" className="mt-10">
        <h2 id="lines-heading" className="text-[22px] font-extrabold tracking-tight text-ink">
          Lines
        </h2>
        <p className="mt-1 text-[14px] text-muted">Every flow, by part of the app, broken ones first.</p>
        <div className="mt-4 space-y-6">
          {parts.map((part, index) => (
            <div key={part.title} role="group" aria-labelledby={`part-${index}`}>
              <h3 id={`part-${index}`} className="flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-[0.14em] text-muted">
                <Icon name={partIcon(part.title)} className="h-3.5 w-3.5" />
                {part.title}
                <span className="font-semibold normal-case tracking-normal">{part.main.length ? `· ${part.main.length} flow${part.main.length === 1 ? '' : 's'}` : ''}</span>
              </h3>
              {part.main.length ? (
                <ul className="mt-2 rounded-xl border border-line glass">
                  {part.main.map((item) => (
                    <LineRow
                      key={item.feature.id}
                      item={item}
                      line={colors.get(item.feature.id)}
                      active={line === item.feature.id}
                      onFocus={() => {
                        const id = networkId(item.feature.id);
                        setLine(line === id ? undefined : id);
                        setStation(undefined);
                        document.getElementById('network-heading')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
                      }}
                    />
                  ))}
                </ul>
              ) : null}
              <SmallThings features={part.rest} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
