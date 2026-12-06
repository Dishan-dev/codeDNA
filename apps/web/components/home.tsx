'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { Icon } from '@codedna/learn-ui';
import type { Feature } from '@codedna/shared';
import { flowTrip } from '@/lib/flow-model';
import { isMain, pageText, partIcon, partsOf, uniqueFlows } from '@/lib/flows';
import { flowViews, type FlowState } from '@/lib/qa-flows';
import { useLiveQa } from '@/lib/qa-live';
import { scanQuality, SEVERITY_ORDER, type Finding } from '@/lib/quality';
import { cn } from '@/lib/utils';
import { findingsByFeature } from './finding-card';
import { HomeTest } from './home-test';
import { Glossed } from './glossary';
import { useRepo } from './repo-shell';
import { ButtonLink, Card, focus } from './ui';

/** A flow's health in one word, with its light. Colour always comes with the word. */
export type Health = 'works' | 'broken' | 'look' | 'untested' | 'testing';
export const HEALTH: Record<Health, { label: string; light: string; text: string }> = {
  broken: { label: 'Broken', light: 'bg-danger shadow-[0_0_8px_1px_rgb(var(--color-danger)/0.7)]', text: 'text-danger' },
  look: { label: 'To look at', light: 'bg-warning shadow-[0_0_8px_1px_rgb(var(--color-warning)/0.6)]', text: 'text-warning' },
  works: { label: 'Works', light: 'codedna-signal', text: 'text-success' },
  testing: { label: 'Testing…', light: 'bg-accent animate-pulse', text: 'text-ink' },
  untested: { label: 'Not tested', light: 'bg-line', text: 'text-muted' },
};
export function healthOf(state: FlowState | undefined): Health {
  if (state === 'failed') return 'broken';
  if (state === 'warning') return 'look';
  if (state === 'passed') return 'works';
  if (state === 'running') return 'testing';
  return 'untested';
}
const ORDER: Record<Health, number> = { broken: 0, look: 1, testing: 2, works: 3, untested: 4 };

export function HealthLight({ health, className }: { health: Health; className?: string }) {
  return <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', HEALTH[health].light, className)} aria-hidden="true" />;
}

interface FlowItem {
  feature: Feature;
  count: number;
  health: Health;
  locked: boolean;
  /** What reading the code found on this flow (not a test result). */
  findings: Finding[];
}

function FlowCard({ item }: { item: FlowItem }) {
  const { bundle, base } = useRepo();
  const { feature, health, locked, count, findings } = item;
  const worst = SEVERITY_ORDER.find((level) => findings.some((finding) => finding.severity === level));
  const unknown = feature.steps.filter((step) => step.confidence === 'gap').length;
  const where = pageText(feature);
  const files = new Set(feature.steps.map((step) => step.code.path)).size;
  return (
    <li>
      <Link
        href={`${base}/flow/${bundle.slugs[feature.id]}`}
        className={cn('codedna-sheen group flex h-full flex-col rounded-2xl border border-line bg-surface p-4 shadow-card transition-all hover:-translate-y-0.5 hover:border-white/20 hover:shadow-lift sm:p-5', health === 'broken' && 'border-danger/40', focus)}
      >
        <span className="flex items-center gap-2 text-[12.5px] font-medium">
          <HealthLight health={health} />
          <span className={HEALTH[health].text}>{HEALTH[health].label}</span>
          {locked ? (
            <span className="ml-auto inline-flex items-center gap-1 text-muted" title="Needs sign-in">
              <Icon name="lock" className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only">Sign-in</span>
            </span>
          ) : null}
        </span>
        <span className="mt-2.5 block text-[16px] font-semibold leading-snug text-ink">{feature.title}</span>
        {where ? <span className="mt-0.5 block truncate text-[13px] text-muted">{where}</span> : null}
        <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-[12.5px] text-muted">
          <span>{`${files} file${files === 1 ? '' : 's'}`}</span>
          {count > 1 ? <span>{`in ${count} places`}</span> : null}
          {unknown ? (
            <span className="inline-flex items-center gap-1" title="Decided while the app runs, so CodeDNA can’t follow it">
              <Icon name="unknown" className="h-3.5 w-3.5" />
              {`${unknown} unknown part${unknown === 1 ? '' : 's'}`}
            </span>
          ) : null}
          {findings.length ? (
            <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium', worst === 'high' ? 'border-danger/40 text-danger' : worst === 'medium' ? 'border-warning/40 text-warning' : 'border-line text-muted')}>
              <Icon name="check" className="h-3.5 w-3.5" />
              {`${findings.length} to check in the code`}
            </span>
          ) : null}
          <Icon name="next" className="ml-auto h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
        </span>
      </Link>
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
    <aside aria-label="What CodeDNA couldn’t read" className="mt-5 flex gap-3 rounded-2xl border border-dashed border-line px-4 py-3 text-[14px] text-muted">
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
    <details className="group mt-3 rounded-xl border border-dashed border-line">
      <summary className={cn('flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-xl px-3 text-[13.5px] text-muted hover:text-ink [&::-webkit-details-marker]:hidden', focus)}>
        <Icon name="next" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" />
        {`${unique.length} small thing${unique.length === 1 ? '' : 's'}: typing, links and the like`}
      </summary>
      <ul className="flex flex-wrap gap-2 px-3 pb-3">
        {unique.map(({ feature }) => (
          <li key={feature.id}>
            <Link href={`${base}/flow/${bundle.slugs[feature.id]}`} className={cn('inline-flex min-h-[32px] max-w-[300px] items-center rounded-full border border-line bg-surface-2 px-3 text-[13px] text-ink hover:border-white/20', focus)}>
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
            .map(({ feature, count }) => ({ feature, count, health: healthOf(views.get(feature.id)?.state), locked: flowTrip(feature).needsSignIn, findings: findings.get(feature.id) ?? [] }))
            .sort((a, b) => ORDER[a.health] - ORDER[b.health]);
          return { title: part.title, main, rest: features.filter((feature) => !isMain(feature)) };
        })
        .filter((part) => part.main.length || part.rest.length)
        .sort((a, b) => Math.min(...a.main.map((item) => ORDER[item.health]), 9) - Math.min(...b.main.map((item) => ORDER[item.health]), 9)),
    [bundle, byId, views, findings],
  );
  const all = parts.flatMap((part) => part.main);
  const count = (health: Health) => all.filter((item) => item.health === health).length;
  const health = [
    { health: 'works' as const, n: count('works'), text: 'work' },
    { health: 'broken' as const, n: count('broken'), text: 'broken' },
    { health: 'look' as const, n: count('look'), text: 'to look at' },
    { health: 'untested' as const, n: count('untested') + count('testing'), text: 'not tested' },
  ].filter((item) => item.n);
  const short = bundle.name.replace(/^.*\//, '');

  return (
    <>
      <header className="codedna-sheen rounded-3xl border border-line bg-surface px-5 py-7 shadow-card sm:px-8 sm:py-9">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{bundle.framework.label}</p>
        <h1 className="mt-2 text-[32px] font-semibold leading-tight tracking-tight text-ink sm:text-[42px]">{short}</h1>
        <p className="mt-3 max-w-3xl text-[16px] leading-relaxed text-ink/80"><Glossed text={bundle.plan.summary.sentence} /></p>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]" aria-label="How the app is doing">
          <span className="font-semibold text-ink">{`${all.length} flow${all.length === 1 ? '' : 's'}`}</span>
          {health.map((item) =>
            item.health === 'broken' ? (
              <Link key={item.health} href={`${base}/broken`} className={cn('inline-flex items-center gap-2 rounded-full text-danger underline-offset-4 hover:underline', focus)}>
                <HealthLight health={item.health} />
                <span>
                  <span className="font-semibold tabular-nums">{item.n}</span> {item.text} — see what to fix
                </span>
              </Link>
            ) : (
              <span key={item.health} className="inline-flex items-center gap-2 text-muted">
                <HealthLight health={item.health} />
                <span>
                  <span className="font-semibold tabular-nums text-ink">{item.n}</span> {item.text}
                </span>
              </span>
            ),
          )}
        </div>
        <HomeTest live={live} />
      </header>
      <AnalysisNotice />

      {all.length === 0 ? (
        <Card className="mt-8 max-w-2xl">
          <h2 className="text-lg font-semibold text-ink">No flows found</h2>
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
      ) : null}

      <div className="mt-8 space-y-10">
        {parts.map((part, index) => (
          <section key={part.title} aria-labelledby={`part-${index}`}>
            <h2 id={`part-${index}`} className="flex items-center gap-2.5 text-[18px] font-semibold tracking-tight text-ink">
              <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface-2 text-muted" aria-hidden="true">
                <Icon name={partIcon(part.title)} className="h-4 w-4" />
              </span>
              {part.title}
              <span className="text-[13px] font-normal text-muted">{part.main.length ? `${part.main.length} flow${part.main.length === 1 ? '' : 's'}` : ''}</span>
            </h2>
            {part.main.length ? (
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {part.main.map((item) => (
                  <FlowCard key={item.feature.id} item={item} />
                ))}
              </ul>
            ) : null}
            <SmallThings features={part.rest} />
          </section>
        ))}
      </div>
    </>
  );
}
