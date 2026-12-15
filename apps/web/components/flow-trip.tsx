'use client';
import NextLink from 'next/link';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { CodePanel, Icon, type Choices, type IconName } from '@codedna/learn-ui';
import type { Step } from '@codedna/shared';
import { brokenReports } from '@/lib/broken';
import { holderOf } from '@/lib/flow-explorer';
import { flowTrip, LAYER_TEXT, type Layer, type TripGate, type TripStop } from '@/lib/flow-model';
import { pageText } from '@/lib/flows';
import { lineColors } from '@/lib/network';
import { scanQuality, SEVERITY_ORDER } from '@/lib/quality';
import { flowViews } from '@/lib/qa-flows';
import { cn } from '@/lib/utils';
import { BrokenCard } from './broken-report';
import { FindingCard } from './finding-card';
import { FlowExplorer, useStored, type Shown } from './flow-explorer';
import { HEALTH, HealthLight, healthOf, type Health } from './health';
import { FlowSwitcher, FullScreenButton, MapStage, setFlowsFull, useFlowsFull } from './map-stage';
import { Glossed } from './glossary';
import { useRepo } from './repo-shell';
import { FlowExplanation } from './flow-explanation';
import { LineBadge } from './transit-map';
import { ButtonLink, PageMessage, Segmented, focus } from './ui';

const LAYER_ICON: Record<Layer, IconName> = { screen: 'screen', server: 'server', database: 'database' };
const STOP_HEALTH = { passed: 'works', failed: 'broken', warning: 'look', untested: 'untested' } as const satisfies Record<TripStop['state'], Health>;

/** The arrow between two stops, with what travels on it. */
function Link({ label }: { label?: string | undefined }) {
  return (
    <li aria-hidden={label ? undefined : true} className="relative flex min-h-[36px] items-center pl-[27px]">
      <span className="absolute bottom-0 left-[27px] top-0 w-px bg-gradient-to-b from-line via-white/20 to-line" />
      {label ? <span className="ml-5 rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[11.5px] text-muted">{label}</span> : null}
    </li>
  );
}

function Gate({ gate, selected, onSelect, inline }: { gate: TripGate; selected: boolean; onSelect: (step: Shown) => void; inline?: ReactNode }) {
  if (gate.unknown)
    return (
      <li id={`stop-${gate.id}`} className="scroll-mt-20 lg:scroll-mt-6">
        <button
          type="button"
          onClick={() => onSelect(gate.step)}
          aria-pressed={selected}
          className={cn('flex w-full flex-wrap items-center gap-3 rounded-xl border border-dashed border-line p-3 text-left text-muted transition-colors hover:border-white/25', selected && 'border-white/40', focus)}
        >
          <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-xl border border-dashed border-line" aria-hidden="true">
            <Icon name="unknown" className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium text-ink">{gate.label}</span>
            <span className="block text-[12.5px]">The database may also check who can do this. CodeDNA can’t see that part.</span>
          </span>
          <span className="rounded-full border border-dashed border-line px-2.5 py-0.5 text-[12px] font-medium">Unknown</span>
        </button>
        {inline}
      </li>
    );
  return (
    <li id={`stop-${gate.id}`} className="scroll-mt-20 lg:scroll-mt-6">
      <button
        type="button"
        onClick={() => onSelect(gate.step)}
        aria-pressed={selected}
        className={cn('flex w-full flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning-soft/60 p-3 text-left transition-colors hover:border-warning/70', selected && 'border-warning', focus)}
      >
        <span className="grid h-[38px] w-[38px] shrink-0 rotate-45 place-items-center rounded-lg border border-warning/50 bg-bg text-warning" aria-hidden="true">
          <Icon name="lock" className="h-4 w-4 -rotate-45" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-ink">{gate.label}</span>
          {gate.condition ? <code className="block truncate font-mono text-[12px] text-muted">{`if (${gate.condition})`}</code> : null}
          {gate.where ? <span className="block text-[12px] text-muted">{`Checked ${gate.where}`}</span> : null}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-bg px-3 py-1 text-[12.5px] font-medium text-warning">
          {gate.exit}
        </span>
      </button>
      {inline}
    </li>
  );
}

/** "email, password (form)" — the data names on a step, with where they come from. */
const dataText = (items: NonNullable<Step['data']>['in']) => items.map((item) => (item.name === '…' ? 'and more CodeDNA couldn’t follow' : item.name)).join(', ');

function Stop({ stop, selected, onSelect, base, slugPath, inline }: { stop: TripStop; selected?: string | undefined; onSelect: (step: Shown) => void; base: string; slugPath?: string | undefined; inline?: ReactNode }) {
  const health = STOP_HEALTH[stop.state];
  const [open, setOpen] = useState(stop.state === 'failed');
  return (
    <li id={`stop-${stop.id}`} className={cn('scroll-mt-20 rounded-xl lg:scroll-mt-6 border glass shadow-card', stop.state === 'failed' ? 'border-danger/50' : stop.state === 'passed' ? 'border-success/30' : 'border-line')}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cn('flex w-full items-center gap-3 rounded-xl text-left', stop.returning ? 'px-3 py-2' : 'p-3', focus)}>
        <span className={cn('grid shrink-0 place-items-center rounded-xl border border-line bg-surface-2', stop.returning ? 'h-7 w-7' : 'h-[38px] w-[38px]', stop.state === 'failed' ? 'text-danger' : 'text-ink')} aria-hidden="true">
          <Icon name={stop.returning ? 'back' : LAYER_ICON[stop.layer]} className={stop.returning ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]'} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block font-semibold', stop.returning ? 'text-[13.5px] text-muted' : 'text-[15px] text-ink')}>{stop.purpose}</span>
          {stop.returning ? null : <span className="block truncate font-mono text-[12px] text-muted">{stop.path}</span>}
        </span>
        <span className={cn('hidden items-center gap-1.5 text-[12px] font-medium sm:inline-flex', HEALTH[health].text)}>
          <HealthLight health={health} />
          {HEALTH[health].label}
        </span>
        <Icon name="next" className={cn('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {stop.failure ? <p className="mx-3 mb-3 rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] text-danger">{stop.failure}</p> : null}
      {stop.unknown ? (
        <p className="mx-3 mb-3 flex items-start gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-[13px] text-muted">
          <Icon name="unknown" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{`Unknown: CodeDNA couldn’t see ${stop.unknown === 1 ? 'one part' : `${stop.unknown} parts`} here, because it’s decided while the app runs.`}</span>
        </p>
      ) : null}
      {open ? (
        <ol className="space-y-1 border-t border-line p-2" aria-label={`What happens in ${stop.path}`}>
          {stop.steps.map((step) => (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => onSelect(step)}
                aria-pressed={selected === step.id}
                className={cn('flex w-full items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-left text-[13.5px] hover:bg-surface-2', selected === step.id && 'bg-accent-soft', focus)}
              >
                <span className="w-10 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-muted">{`:${step.code.highlightLine}`}</span>
                <span className="min-w-0 flex-1 text-ink">
                  {step.plain || step.title}
                  {step.data?.in.length ? <span className="mt-0.5 block font-mono text-[11.5px] text-muted">{`receives: ${dataText(step.data.in)}`}</span> : null}
                  {step.data?.out.length ? <span className="mt-0.5 block font-mono text-[11.5px] text-muted">{`passes on: ${dataText(step.data.out)}`}</span> : null}
                </span>
              </button>
            </li>
          ))}
          {slugPath && stop.layer !== 'database' ? (
            <li className="px-2.5 pt-1">
              <NextLink href={`${base}/file/${slugPath}`} className={cn('text-[12.5px] font-medium text-muted underline-offset-4 hover:text-ink hover:underline', focus)}>
                {`About ${stop.path.split('/').pop()} →`}
              </NextLink>
            </li>
          ) : null}
        </ol>
      ) : null}
      {inline}
    </li>
  );
}

/** The picked step's code: beside the trip on wide screens, under its stop on phones. */
function CodeDetail({ shown }: { shown: Shown }) {
  return (
    <>
      <p className="mb-2 text-[13.5px] text-muted">
        <span className="font-semibold text-ink">{shown.title}</span>
        {shown.plain && shown.plain !== shown.title ? (
          <>
            {' — '}
            <Glossed text={shown.plain} />
          </>
        ) : null}
      </p>
      <CodePanel code={shown.code} label={shown.code.path} />
      {shown.confidence === 'gap' && shown.unknownReason !== shown.plain ? (
        <p className="mt-2 flex items-start gap-2 text-[13px] text-muted">
          <Icon name="unknown" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <Glossed text={shown.unknownReason ?? 'CodeDNA couldn’t see this part: it’s decided while the app runs.'} />
        </p>
      ) : null}
    </>
  );
}

/**
 * The flow trip: "How does this flow work, and where does it break?" Each file is a stop, each
 * arrow says what travels on it, sign-in checks are gates with a side exit, and the last test
 * colours each stop. Tap a step to see its code with the line highlighted.
 */
export function FlowTrip({ slug }: { slug: string }) {
  const { bundle, base, qa } = useRepo();
  const featureId = Object.keys(bundle.slugs).find((id) => bundle.slugs[id] === slug);
  const feature = bundle.features.find((item) => item.id === featureId);
  // Which way each branch in the code goes on the map; empty means the way most of the code takes.
  const [choices, setChoices] = useState<Choices>({});
  const trip = useMemo(() => (feature ? flowTrip(feature, qa.report, choices) : undefined), [feature, qa.report, choices]);
  // Map or list: the map unless the learner picked the list, which is remembered.
  const [view, setView] = useStored<'map' | 'list'>('codedna:flow-view', 'map', ['map', 'list']);
  const state = useMemo(() => (feature ? flowViews([feature], qa.report).get(feature.id)?.state : undefined), [feature, qa.report]);
  const line = useMemo(() => (feature ? lineColors(bundle).get(feature.id) : undefined), [bundle, feature]);
  const firstBroken = trip?.items.find((item): item is TripStop => item.type === 'stop' && item.state === 'failed');
  const broken = useMemo(() => (feature ? brokenReports(qa.report, [feature]) : []), [feature, qa.report]);
  const [picked, setPicked] = useState<Shown | undefined>(firstBroken?.steps[0]);
  const full = useFlowsFull();
  const findings = useMemo(
    () => (feature ? scanQuality(bundle).findings.filter((item) => item.featureId === feature.id).sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)) : []),
    [bundle, feature],
  );
  if (!feature || !trip)
    return (
      <PageMessage title="That flow isn’t here">
        <p>The code may have changed since this link was made.</p>
        <ButtonLink href={base} className="mt-6">
          See all flows
        </ButtonLink>
      </PageMessage>
    );
  const health = healthOf(state);
  const stops = trip.items.filter((item): item is TripStop => item.type === 'stop');
  const files = new Set(stops.filter((stop) => stop.layer !== 'database').map((stop) => stop.path)).size;
  const saves = stops.some((stop) => stop.layer === 'database');
  const where = pageText(feature);
  const lesson = Object.values(bundle.plan.lessons).find((item) => item.featureId === feature.id);
  const first = trip.items[0];
  const shown = picked && holderOf(trip.items, picked.id) >= 0 ? picked : (firstBroken?.steps[0] ?? (first ? (first.type === 'gate' ? first.step : first.steps[0]) : undefined));
  const mapShown = view === 'map';
  /** Show one way of a branch on the map (and in the list), and walk to its first step. */
  const choose = (branchId: string, outcomeId: string, next?: string) => {
    setChoices((current) => ({ ...current, [branchId]: outcomeId }));
    const step = next ? feature.steps.find((entry) => entry.id === next) : undefined;
    if (step) setPicked(step);
  };
  let lastLayer: Layer | undefined;
  /** Pick a step and bring its stop into view (its code shows beside it, or under it on phones). */
  const show = (step: Shown) => {
    setPicked(step);
    const holder = trip.items.find((item) => (item.type === 'gate' ? item.step.id === step.id : item.steps.some((entry) => entry.id === step.id)));
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // On the map the explorer brings the stop into sight; the page only needs to reach the map.
    requestAnimationFrame(() => document.getElementById(holder && !mapShown ? `stop-${holder.id}` : 'trip')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }));
  };
  /** The traced step a finding points at ("path:line"), or the first step in that file. */
  const stepAt = (where: string | undefined) => {
    if (!where) return undefined;
    const [path, line] = [where.slice(0, where.lastIndexOf(':')), Number(where.slice(where.lastIndexOf(':') + 1))];
    const all = stops.flatMap((stop) => stop.steps);
    return all.find((step) => step.code.path === path && step.code.highlightLine === line) ?? all.find((step) => step.code.path === path);
  };
  const inline = shown ? (
    <div className="border-t border-line p-3 lg:hidden">
      <CodeDetail shown={shown} />
    </div>
  ) : null;

  return (
    <div style={line ? ({ '--line': line.color } as CSSProperties) : undefined}>
      <ButtonLink href={base} variant="quiet" icon="back" className="-ml-2 text-sm text-muted">
        All flows
      </ButtonLink>
      <header className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className={cn('inline-flex items-center gap-2 text-[13px] font-medium', HEALTH[health].text)}>
            <HealthLight health={health} />
            {HEALTH[health].label}
            {trip.needsSignIn ? (
              <span className="inline-flex items-center gap-1 text-muted">
                · <Icon name="lock" className="h-3.5 w-3.5" /> {trip.roles.length ? `${trip.roles.join(' or ')} only` : 'needs sign-in'}
              </span>
            ) : null}
          </p>
          <h1 className="mt-1.5 flex items-center gap-3 text-3xl font-extrabold tracking-tight text-ink sm:text-[36px]">
            {line ? <LineBadge line={line} size="lg" /> : null}
            {feature.title}
          </h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
            {[where, `goes through ${files} file${files === 1 ? '' : 's'}`, saves ? 'saves or reads data' : undefined].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lesson ? (
            <ButtonLink href={`${base}/learn/${lesson.id}`} icon="book">
              Open lesson
            </ButtonLink>
          ) : null}
          <ButtonLink href={`${base}/story/${slug}`} variant="secondary" icon="play">
            Watch it
          </ButtonLink>
          <ButtonLink href={bundle.source === 'local' ? `${base}/qa` : `${base}/qa/reports`} variant={lesson ? 'quiet' : 'primary'} icon="check">
            Go to its tests
          </ButtonLink>
        </div>
      </header>

      {broken.length ? (
        <section aria-labelledby="broken-heading" className="mt-8">
          <h2 id="broken-heading" className="text-[18px] font-semibold text-ink">
            {`What broke in the last test (${broken.length})`}
          </h2>
          <div className="mt-3 space-y-3">
            {broken.map((item) => (
              <BrokenCard
                key={item.id}
                item={item}
                onShow={() => {
                  const step = feature.steps.find((entry) => entry.id === item.stepId);
                  if (step) show(step);
                }}
              />
            ))}
          </div>
        </section>
      ) : trip.failure ? (
        <p className="mt-6 rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-[14px] text-danger">{`The last test broke: ${trip.failure}`}</p>
      ) : null}

      <FlowExplanation feature={feature} />

      <ul aria-label="How to read this trip" className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-muted">
        <li className="inline-flex items-center gap-1.5">
          <HealthLight health="works" />
          <HealthLight health="broken" />
          <HealthLight health="untested" />
          What the last test saw
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="grid h-3.5 w-3.5 rotate-45 place-items-center rounded-[3px] border border-warning/60" aria-hidden="true" />
          A sign-in or permission check
        </li>
        <li className="inline-flex items-center gap-1.5">
          <Icon name="unknown" className="h-3.5 w-3.5" />
          Unknown: decided while the app runs
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span className="rounded-full border border-line px-1.5 font-mono text-[10.5px]" aria-hidden="true">
            data
          </span>
          What travels to the next file
        </li>
        <li className="inline-flex items-center gap-1.5">
          <Icon name="branch" className="h-3.5 w-3.5" />
          The code can go another way
        </li>
      </ul>

      <div id="trip" className="mt-4 scroll-mt-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented
            label="Show the flow as"
            value={mapShown ? 'map' : 'list'}
            onChange={setView}
            options={[
              { id: 'map', label: 'Map', hint: 'The flow as a map you can move around' },
              { id: 'list', label: 'List', hint: 'The same flow as a list, in order' },
            ]}
          />
          {mapShown ? <FullScreenButton onClick={() => setFlowsFull(true)} /> : null}
          {Object.keys(choices).length ? (
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <Icon name="branch" className="h-3.5 w-3.5" />
              Showing another way through the code.
              <button type="button" onClick={() => setChoices({})} className={cn('font-medium text-ink underline-offset-4 hover:underline', focus)}>
                Back to the usual way
              </button>
            </p>
          ) : null}
        </div>
        {shown && !full ? (
          <div className={mapShown ? '' : 'hidden'}>
            <FlowExplorer key={feature.id} feature={feature} trip={trip} choices={choices} shown={shown} base={base} onPick={setPicked} onChoose={choose} />
          </div>
        ) : null}
        {shown && full ? (
          <MapStage
            label={`Flow map, full screen: ${feature.title}`}
            style={line ? ({ '--line': line.color } as CSSProperties) : undefined}
            onClose={() => setFlowsFull(false)}
            sidebar={<FlowSwitcher current={feature.id} hrefOf={(item) => `${base}/flow/${bundle.slugs[item.id]}`} />}
            title={
              <>
                {line ? <LineBadge line={line} /> : null}
                <h2 className="min-w-0 truncate text-[17px] font-extrabold text-ink">{feature.title}</h2>
                <span className={cn('hidden items-center gap-1.5 text-[12.5px] font-bold sm:inline-flex', HEALTH[health].text)}>
                  <HealthLight health={health} />
                  {HEALTH[health].label}
                </span>
                <ButtonLink href={`${base}/story/${slug}`} variant="quiet" icon="play" className="ml-auto hidden text-[13px] md:inline-flex">
                  Watch it
                </ButtonLink>
              </>
            }
          >
            <FlowExplorer key={feature.id} fill feature={feature} trip={trip} choices={choices} shown={shown} base={base} onPick={setPicked} onChoose={choose} />
          </MapStage>
        ) : null}
      <div className={cn('grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]', mapShown && 'hidden')}>
          <ol className="min-w-0" aria-label="The trip through the files">
            {trip.items.map((item, index) => {
              const layer = item.type === 'stop' ? item.layer : undefined;
              const heading = layer && layer !== lastLayer ? layer : undefined;
              if (layer) lastLayer = layer;
              return [
                heading ? (
                  <li key={`${item.id}-layer`} className={cn('flex items-center gap-2 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted', index > 0 && 'pt-1')} title={LAYER_TEXT[heading].about}>
                    <Icon name={LAYER_ICON[heading]} className="h-3.5 w-3.5" />
                    {LAYER_TEXT[heading].label}
                  </li>
                ) : null,
                item.type === 'gate' ? (
                  <Gate key={item.id} gate={item} selected={shown?.id === item.step.id} onSelect={setPicked} inline={shown?.id === item.step.id ? inline : undefined} />
                ) : (
                  <Stop key={item.id} stop={item} selected={shown?.id} onSelect={setPicked} base={base} slugPath={item.path.split('/').map(encodeURIComponent).join('/')} inline={shown && item.steps.some((step) => step.id === shown.id) ? inline : undefined} />
                ),
                index < trip.items.length - 1 ? <Link key={`${item.id}-link`} label={trip.links.get(index)} /> : null,
              ];
            })}
          </ol>
          <aside className="hidden min-w-0 lg:sticky lg:top-6 lg:block lg:self-start" aria-label="The code">
            {shown ? <CodeDetail shown={shown} /> : <p className="text-[14px] text-muted">Tap a step to see its code.</p>}
          </aside>
        </div>
      </div>

      {findings.length ? (
        <section aria-labelledby="findings-heading" className="mt-8">
          <h2 id="findings-heading" className="text-[18px] font-semibold text-ink">
            {`Worth a look in the code (${findings.length})`}
          </h2>
          <p className="mt-1 text-[13.5px] text-muted">Read from the code, not from a test: each one is a place to look, not a proven bug.</p>
          <ul className="mt-3 space-y-2.5">
            {findings.map((finding) => {
              const step = stepAt(finding.where);
              return (
                <FindingCard key={finding.id} finding={finding}>
                  {step ? (
                    <button type="button" onClick={() => show(step)} className={cn('font-medium text-accent hover:underline', focus)}>
                      Show the code
                    </button>
                  ) : null}
                </FindingCard>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
