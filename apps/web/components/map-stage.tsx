'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@codedna/learn-ui';
import type { Feature } from '@codedna/shared';
import { isMain, partsOf, uniqueFlows } from '@/lib/flows';
import { lineColors } from '@/lib/network';
import { flowViews } from '@/lib/qa-flows';
import { cn } from '@/lib/utils';
import { HEALTH, HealthLight, healthOf, type Health } from './health';
import { useRepo } from './repo-shell';
import { LineBadge } from './transit-map';
import { focus } from './ui';

/*
 * Full screen for the maps: the map takes the whole window, and a sidebar lists every flow so you
 * can switch between them without scrolling the page up and down.
 */

// Whether flow pages open full screen. Kept outside React so it lasts while you switch flows (each
// flow is its own page), and ends when you leave full screen or reload.
let flowsFull = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function setFlowsFull(value: boolean) {
  flowsFull = value;
  listeners.forEach((listener) => listener());
}
export function useFlowsFull(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => flowsFull,
    () => false,
  );
}

export interface FlowListItem {
  feature: Feature;
  health: Health;
  line: { color: string; code: string } | undefined;
}
const ORDER: Record<Health, number> = { broken: 0, flaky: 1, look: 2, testing: 3, works: 4, untested: 5 };

/** Every main flow, by part of the app, broken ones first: the same order as Home. */
export function useFlowList(): { title: string; flows: FlowListItem[] }[] {
  const { bundle, qa } = useRepo();
  return useMemo(() => {
    const views = flowViews(bundle.features, qa.report);
    const colors = lineColors(bundle);
    const byId = new Map(bundle.features.map((feature) => [feature.id, feature]));
    return partsOf(bundle)
      .map((part) => ({
        title: part.title,
        flows: uniqueFlows(part.featureIds.map((id) => byId.get(id)).filter((feature): feature is Feature => !!feature && isMain(feature)))
          .map(({ feature }) => ({ feature, health: healthOf(views.get(feature.id)?.state), line: colors.get(feature.id) }))
          .sort((a, b) => ORDER[a.health] - ORDER[b.health]),
      }))
      .filter((part) => part.flows.length);
  }, [bundle, qa.report]);
}

/**
 * The list of flows in the full-screen sidebar. Each one is a link (`hrefOf`, to switch page) or a
 * button (`onPick`, to show it on the same map). `current` is marked.
 */
export function FlowSwitcher({ current, hrefOf, onPick, heading = 'Flows' }: { current?: string | undefined; hrefOf?: (feature: Feature) => string; onPick?: (feature: Feature) => void; heading?: string }) {
  const parts = useFlowList();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = parts.map((part) => ({ ...part, flows: needle ? part.flows.filter((item) => `${item.feature.title} ${part.title} ${item.feature.page ?? ''}`.toLowerCase().includes(needle)) : part.flows })).filter((part) => part.flows.length);
  const total = parts.reduce((sum, part) => sum + part.flows.length, 0);
  return (
    <nav aria-label={heading} className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-line p-3">
        <h2 className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">
          {heading}
          <span className="rounded bg-surface-2 px-1.5 py-[3px] text-[11px] tabular-nums leading-none text-ink/80">{total}</span>
        </h2>
        {total > 6 ? (
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a flow"
            aria-label="Find a flow"
            className={cn('mt-2.5 h-9 w-full rounded-lg border border-line bg-bg px-3 text-[13.5px] text-ink placeholder:text-muted', focus)}
          />
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {shown.length ? (
          shown.map((part) => (
            <section key={part.title} className="mb-3 last:mb-0">
              <h3 className="px-2 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-muted">{part.title}</h3>
              <ul className="space-y-0.5">
                {part.flows.map((item) => {
                  const on = item.feature.id === current;
                  const body = (
                    <>
                      {item.line ? <LineBadge line={item.line} size="sm" /> : <span className="h-5 w-5 shrink-0" />}
                      <span className="min-w-0 flex-1 truncate">{item.feature.title}</span>
                      <HealthLight health={item.health} />
                      <span className="sr-only">{`, ${HEALTH[item.health].label}`}</span>
                    </>
                  );
                  const className = cn('flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13.5px] font-semibold', on ? 'bg-accent-soft text-ink shadow-[inset_3px_0_0_rgb(var(--color-accent))]' : 'text-ink/85 hover:bg-surface-2', focus);
                  return (
                    <li key={item.feature.id}>
                      {hrefOf ? (
                        <Link href={hrefOf(item.feature)} replace scroll={false} aria-current={on ? 'page' : undefined} className={className}>
                          {body}
                        </Link>
                      ) : (
                        <button type="button" onClick={() => onPick?.(item.feature)} aria-pressed={on} className={className}>
                          {body}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        ) : (
          <p className="px-2 py-3 text-[13px] text-muted">No flow matches.</p>
        )}
      </div>
    </nav>
  );
}

/** The button that opens a map full screen. */
export function FullScreenButton({ onClick, label = 'Full screen' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn('glass-pane inline-flex h-[42px] items-center gap-2 rounded-lg border border-line px-3 text-[13px] font-bold text-ink hover:border-accent/60', focus)}>
      <Icon name="expand" className="h-4 w-4" />
      {label}
    </button>
  );
}

/**
 * The full-screen stage: a sidebar (the flows) beside the map. Escape or the button closes it and
 * puts focus back where it was. On phones the sidebar slides over the map from a button.
 */
export function MapStage({ label, title, sidebar, onClose, children, style }: { label: string; title: ReactNode; sidebar: ReactNode; onClose: () => void; children: ReactNode; style?: CSSProperties | undefined }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState(false);
  const [mounted, setMounted] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    setMounted(true);
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  // Focus moves into the stage once it is on screen.
  useEffect(() => {
    if (mounted) closeButton.current?.focus({ preventScroll: true });
  }, [mounted]);
  if (!mounted) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-[80] flex bg-bg text-ink" style={style}>
      {panel ? <div className="fixed inset-0 z-10 bg-black/60 lg:hidden" onClick={() => setPanel(false)} aria-hidden="true" /> : null}
      <aside
        className={cn(
          'glass-bar flex w-[288px] shrink-0 flex-col border-r border-line',
          'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-20 max-lg:shadow-lift max-lg:transition-transform',
          panel ? 'max-lg:translate-x-0' : 'max-lg:invisible max-lg:-translate-x-full',
        )}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('a, button[aria-pressed]')) setPanel(false);
        }}
      >
        {sidebar}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass-bar flex min-h-[60px] items-center gap-3 border-b border-line px-3 sm:px-4">
          <button type="button" onClick={() => setPanel(true)} className={cn('grid h-9 w-9 place-items-center rounded-lg border border-line text-ink lg:hidden', focus)} aria-label="Show the flows">
            <Icon name="list" className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3">{title}</div>
          <button ref={closeButton} type="button" onClick={onClose} title="Exit full screen (Esc)" className={cn('glass-pane inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[13px] font-bold text-ink hover:border-accent/60', focus)}>
            <Icon name="shrink" className="h-4 w-4" />
            <span className="max-sm:sr-only">Exit full screen</span>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden p-3 sm:p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
