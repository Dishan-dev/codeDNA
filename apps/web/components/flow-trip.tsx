'use client';
import NextLink from 'next/link';
import { useMemo, useState } from 'react';
import { CodePanel, Icon, type IconName } from '@codedna/learn-ui';
import type { Step } from '@codedna/shared';

/** What the code panel shows: a traced step, or the code behind a gate. */
type Shown = TripGate['step'];
import { brokenReports } from '@/lib/broken';
import { flowTrip, LAYER_TEXT, type Layer, type TripGate, type TripStop } from '@/lib/flow-model';
import { pageText } from '@/lib/flows';
import { flowViews } from '@/lib/qa-flows';
import { cn } from '@/lib/utils';
import { BrokenCard } from './broken-report';
import { HEALTH, HealthLight, healthOf, type Health } from './home';
import { Glossed } from './glossary';
import { useRepo } from './repo-shell';
import { ButtonLink, PageMessage, focus } from './ui';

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

function Gate({ gate, selected, onSelect }: { gate: TripGate; selected: boolean; onSelect: (step: Shown) => void }) {
  if (gate.unknown)
    return (
      <li>
        <button
          type="button"
          onClick={() => onSelect(gate.step)}
          aria-pressed={selected}
          className={cn('flex w-full flex-wrap items-center gap-3 rounded-2xl border border-dashed border-line p-3 text-left text-muted transition-colors hover:border-white/25', selected && 'border-white/40', focus)}
        >
          <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-xl border border-dashed border-line" aria-hidden="true">
            <Icon name="unknown" className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium text-ink">{gate.label}</span>
            <span className="block text-[12.5px]">The database may also check who can do this. CodeDNA can’t see that part.</span>
          </span>
        </button>
      </li>
    );
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(gate.step)}
        aria-pressed={selected}
        className={cn('flex w-full flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-warning-soft/60 p-3 text-left transition-colors hover:border-warning/70', selected && 'border-warning', focus)}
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
    </li>
  );
}

/** "email, password (form)" — the data names on a step, with where they come from. */
const dataText = (items: NonNullable<Step['data']>['in']) => items.map((item) => (item.name === '…' ? 'and more CodeDNA couldn’t follow' : item.name)).join(', ');

function Stop({ stop, selected, onSelect, base, slugPath }: { stop: TripStop; selected?: string | undefined; onSelect: (step: Shown) => void; base: string; slugPath?: string | undefined }) {
  const health = STOP_HEALTH[stop.state];
  const [open, setOpen] = useState(stop.state === 'failed');
  return (
    <li className={cn('codedna-sheen rounded-2xl border bg-surface shadow-card', stop.state === 'failed' ? 'border-danger/50' : stop.state === 'passed' ? 'border-success/30' : 'border-line')}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cn('flex w-full items-center gap-3 rounded-2xl text-left', stop.returning ? 'px-3 py-2' : 'p-3', focus)}>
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
      {stop.unknown ? <p className="mx-3 mb-3 rounded-xl border border-dashed border-danger/40 px-3 py-2 text-[13px] text-muted">{`CodeDNA couldn’t see ${stop.unknown === 1 ? 'one part' : `${stop.unknown} parts`} here: it’s decided while the app runs.`}</p> : null}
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
    </li>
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
  const trip = useMemo(() => (feature ? flowTrip(feature, qa.report) : undefined), [feature, qa.report]);
  const state = useMemo(() => (feature ? flowViews([feature], qa.report).get(feature.id)?.state : undefined), [feature, qa.report]);
  const firstBroken = trip?.items.find((item): item is TripStop => item.type === 'stop' && item.state === 'failed');
  const broken = useMemo(() => (feature ? brokenReports(qa.report, [feature]) : []), [feature, qa.report]);
  const [picked, setPicked] = useState<Shown | undefined>(firstBroken?.steps[0]);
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
  const shown = picked ?? stops[0]?.steps[0];
  let lastLayer: Layer | undefined;

  return (
    <div>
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
          <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-ink sm:text-[34px]">{feature.title}</h1>
          <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
            {[where, `goes through ${files} file${files === 1 ? '' : 's'}`, saves ? 'saves or reads data' : undefined].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={`${base}/story/${slug}`} variant="secondary" icon="play">
            Watch it
          </ButtonLink>
          {lesson ? (
            <ButtonLink href={`${base}/learn/${lesson.id}`} variant="secondary" icon="book">
              Lesson
            </ButtonLink>
          ) : null}
          <ButtonLink href={`${base}/qa`} icon="check">
            Test this flow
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
                  if (step) setPicked(step);
                  document.getElementById('trip')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              />
            ))}
          </div>
        </section>
      ) : trip.failure ? (
        <p className="mt-6 rounded-2xl border border-danger/40 bg-danger-soft px-4 py-3 text-[14px] text-danger">{`The last test broke: ${trip.failure}`}</p>
      ) : null}

      <div id="trip" className="mt-8 grid scroll-mt-6 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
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
              item.type === 'gate' ? <Gate key={item.id} gate={item} selected={shown?.id === item.step.id} onSelect={setPicked} /> : <Stop key={item.id} stop={item} selected={shown?.id} onSelect={setPicked} base={base} slugPath={item.path.split('/').map(encodeURIComponent).join('/')} />,
              index < trip.items.length - 1 ? <Link key={`${item.id}-link`} label={trip.links.get(index)} /> : null,
            ];
          })}
        </ol>
        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start" aria-label="The code">
          {shown ? (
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
              {shown.confidence === 'gap' ? <p className="mt-2 text-[13px] text-muted"><Glossed text={shown.unknownReason ?? 'CodeDNA couldn’t see this part: it’s decided while the app runs.'} /></p> : null}
            </>
          ) : (
            <p className="text-[14px] text-muted">Tap a step to see its code.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
