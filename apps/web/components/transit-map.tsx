'use client';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { Icon, type IconName, type StepCoverage } from '@codedna/learn-ui';
import { LAYER_TEXT, type Layer } from '@/lib/flow-model';
import { layoutNetwork, LINE_GAP, lineOffset, needsOverview, networkParts, stationState, trackPath, type NetLine, type Network, type Station } from '@/lib/network';
import type { Finding } from '@/lib/quality';
import { cn } from '@/lib/utils';
import { useReducedMotion } from './flow-strip';
import { focus } from './ui';
import { NetworkOverview } from './network-overview';

/**
 * The transit map: the whole app, every flow a coloured line, every file a station. One drawing
 * for several questions, picked by the lens: what runs where (lines), who gets how far (access),
 * where the code looks risky (quality), and what the last test saw (tests).
 */

export type Lens =
  | { kind: 'lines' }
  /** For each line, the trip item of the check that turns this person away; absent when nothing does. */
  | { kind: 'access'; blocked: Map<string, number | 'start'>; who: string }
  | { kind: 'quality'; findings: Map<string, Finding[]> }
  | { kind: 'tests' };

export const LAYER_ICON: Record<Layer, IconName> = { screen: 'screen', server: 'server', database: 'database' };
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 1.8;
const STATE_TEXT: Record<StepCoverage, string> = { passed: 'Worked in the last test', failed: 'Broke in the last test', warning: 'Worked, with something to look at', untested: 'Not tested' };

/** A line's badge: its letter in its colour, like the roundel of a metro line. */
export function LineBadge({ line, size = 'md', className }: { line: Pick<NetLine, 'color' | 'code'>; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-grid shrink-0 place-items-center rounded-full font-extrabold leading-none text-on-accent', size === 'sm' ? 'h-5 min-w-5 px-1 text-[10.5px]' : size === 'lg' ? 'h-9 min-w-9 px-1.5 text-[15px]' : 'h-6 min-w-6 px-1 text-[12px]', className)}
      style={{ backgroundColor: `rgb(${line.color})` }}
    >
      {line.code}
    </span>
  );
}

// ——— Camera: pan, zoom and fit, shared by the maps ———

export interface View {
  x: number;
  y: number;
  k: number;
}

/** Drag to pan, Ctrl + scroll or buttons to zoom, fit to see everything. Plain scrolling still scrolls the page. */
export function useCamera(content: { width: number; height: number }, viewport: RefObject<HTMLDivElement | null>) {
  const reduced = useReducedMotion();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [smooth, setSmooth] = useState(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | undefined>(undefined);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport]);

  const fitted = useCallback(
    (padding = 24): View => {
      if (!box.width) return { x: 0, y: 0, k: 1 };
      const k = Math.min(1, Math.max(MIN_ZOOM, Math.min((box.width - padding * 2) / content.width, (box.height - padding * 2) / content.height)));
      return { k, x: (box.width - content.width * k) / 2, y: (box.height - content.height * k) / 2 };
    },
    [box, content.width, content.height],
  );
  const fit = useCallback(() => {
    setSmooth(!reduced);
    setView(fitted());
  }, [fitted, reduced]);
  const zoomBy = useCallback(
    (factor: number) => {
      setSmooth(!reduced);
      setView((current) => {
        const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
        const point = { x: box.width / 2, y: box.height / 2 };
        return { k, x: point.x - ((point.x - current.x) * k) / current.k, y: point.y - ((point.y - current.y) * k) / current.k };
      });
    },
    [box, reduced],
  );
  /** Frame one part of the map (a line, say), no bigger than life size. */
  const frame = useCallback(
    (area: { x: number; y: number; width: number; height: number }, padding = 72) => {
      if (!box.width) return;
      const k = Math.min(1, Math.max(MIN_ZOOM, Math.min((box.width - padding * 2) / Math.max(1, area.width), (box.height - padding * 2) / Math.max(1, area.height))));
      setSmooth(!reduced);
      setView({ k, x: (box.width - area.width * k) / 2 - area.x * k, y: (box.height - area.height * k) / 2 - area.y * k });
    },
    [box, reduced],
  );
  /** Bring a point of the map into sight, moving as little as possible. */
  const reveal = useCallback(
    (x: number, y: number, margin = 120) => {
      setView((current) => {
        const [sx, sy] = [current.x + x * current.k, current.y + y * current.k];
        let { x: nx, y: ny } = current;
        if (sx < margin) nx += margin - sx;
        else if (sx > box.width - margin) nx -= sx - (box.width - margin);
        if (sy < margin / 2) ny += margin / 2 - sy;
        else if (sy > box.height - margin / 2) ny -= sy - (box.height - margin / 2);
        if (nx === current.x && ny === current.y) return current;
        setSmooth(!reduced);
        return { ...current, x: nx, y: ny };
      });
    },
    [box, reduced],
  );

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      const rect = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        setSmooth(false);
        setView((current) => {
          const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * Math.exp(-event.deltaY * 0.0022)));
          const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
          return { k, x: point.x - ((point.x - current.x) * k) / current.k, y: point.y - ((point.y - current.y) * k) / current.k };
        });
      } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) {
        event.preventDefault();
        setSmooth(false);
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        setView((current) => ({ ...current, x: current.x - delta }));
      }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [viewport]);

  const handlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || (event.target as HTMLElement).closest('button, a')) return;
      drag.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      setSmooth(false);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const start = drag.current;
      if (!start) return;
      setView((current) => ({ ...current, x: start.vx + event.clientX - start.x, y: start.vy + event.clientY - start.y }));
    },
    onPointerUp: () => {
      drag.current = undefined;
    },
    onPointerCancel: () => {
      drag.current = undefined;
    },
  };
  return { box, view, setView, smooth, setSmooth, fit, fitted, zoomBy, reveal, frame, handlers, reduced };
}

export function ZoomControls({ k, onZoom, onFit, fitLabel }: { k: number; onZoom: (factor: number) => void; onFit: () => void; fitLabel: string }) {
  const button = cn('grid h-8 min-w-8 place-items-center rounded-md px-2 text-[13px] font-semibold text-muted hover:bg-surface-2 hover:text-ink', focus);
  return (
    <div className="glass-pane flex items-center gap-0.5 rounded-lg border border-line p-1" role="group" aria-label="Zoom">
      <button type="button" className={button} onClick={() => onZoom(1 / 1.2)} aria-label="Zoom out" title="Zoom out">
        −
      </button>
      <span className="w-11 text-center font-mono text-[11.5px] tabular-nums text-muted">{`${Math.round(k * 100)}%`}</span>
      <button type="button" className={button} onClick={() => onZoom(1.2)} aria-label="Zoom in" title="Zoom in">
        +
      </button>
      <button type="button" className={button} onClick={onFit} aria-label={fitLabel} title={fitLabel}>
        Fit
      </button>
    </div>
  );
}

// ——— The drawing ———

/** Does a person get along this stretch of the line (from visit `at - 1` to visit `at`)? */
function reachable(line: NetLine, at: number, lens: Lens): boolean {
  if (lens.kind !== 'access') return true;
  const block = lens.blocked.get(line.feature.id);
  if (block === undefined) return true;
  if (block === 'start') return false;
  return line.items[at]! < block;
}

/** Which stations a person reaches on at least one line. */
function reachedStations(network: Network, lens: Lens): Set<string> | undefined {
  if (lens.kind !== 'access') return undefined;
  const reached = new Set<string>();
  for (const line of network.lines) {
    const block = lens.blocked.get(line.feature.id);
    if (block === 'start') continue;
    line.visits.forEach((id, at) => {
      if (block === undefined || line.items[at]! < block) reached.add(id);
    });
  }
  return reached;
}

function stationShape(station: Station): string {
  if (station.layer === 'screen') return 'rounded-full';
  if (station.layer === 'server') return 'rounded-[6px]';
  return '[border-radius:50%/34%]';
}

function stationLabel(network: Network, station: Station, lens: Lens, findings: Finding[] | undefined, reached: Set<string> | undefined): string {
  const names = station.lines.map((id) => network.lines.find((line) => line.feature.id === id)!.feature.title);
  const parts = [`${LAYER_TEXT[station.layer].label}: ${station.label}.`, station.layer === 'database' ? `Read or saved in ${station.path}.` : `${station.path}.`, `${names.length === 1 ? 'Line' : `${names.length} lines`}: ${names.join(', ')}.`];
  if (station.unknown) parts.push(`${station.unknown === 1 ? 'One unknown part' : `${station.unknown} unknown parts`}.`);
  if (lens.kind === 'tests') parts.push(`${STATE_TEXT[stationState(station)]}.`);
  if (lens.kind === 'quality' && findings?.length) parts.push(`${findings.length} to check in the code.`);
  if (reached && !reached.has(station.id)) parts.push(`${lens.kind === 'access' ? lens.who : 'They'} can’t reach this.`);
  return parts.join(' ');
}

const STATE_RING: Record<StepCoverage, string> = { passed: 'border-success', failed: 'border-danger', warning: 'border-warning', untested: '' };

export type MapScope = { kind: 'overview' | 'all' } | { kind: 'part'; title: string };

interface TransitMapProps {
  network: Network;
  label: string;
  lens: Lens;
  selected?: string | undefined;
  focusLine?: string | undefined;
  onSelect: (station: string | undefined) => void;
  onLine?: (featureId: string | undefined) => void;
  toolbar?: ReactNode;
  height?: number;
  fill?: boolean;
  scope?: MapScope;
  onScope?: (scope: MapScope) => void;
}

/** Overview → part → flow. Every focused view is laid out again, with the original line IDs. */
export function TransitMap(props: TransitMapProps) {
  const { network, focusLine, onLine, onSelect, fill } = props;
  const parts = useMemo(() => networkParts(network), [network]);
  const [localScope, setScope] = useState<MapScope>(() => ({ kind: needsOverview(network.lines) ? 'overview' : 'all' }));
  const scope = props.scope ?? localScope;
  const [localLine, setLocalLine] = useState<string>();
  const lineId = onLine ? focusLine : localLine;
  const active = network.lines.find((line) => line.feature.id === lineId);
  const part = scope.kind === 'part' ? parts.find((item) => item.title === scope.title) : undefined;
  const shown = useMemo(() => active ? layoutNetwork([active]) : part ? layoutNetwork(part.lines) : network, [active, part, network]);
  const overview = !active && (scope.kind === 'overview' || (part && needsOverview(part.lines)));
  const pickLine = (id: string | undefined) => {
    if (onLine) onLine(id);
    else setLocalLine(id);
    onSelect(undefined);
  };
  const changeScope = (next: typeof scope) => {
    if (props.onScope) props.onScope(next);
    else setScope(next);
    pickLine(undefined);
  };
  const button = cn('min-h-10 rounded-lg border px-3 text-[12px] font-bold', focus);
  const scopeKey = active?.feature.id ?? (scope.kind === 'part' ? `part:${scope.title}` : scope.kind);
  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col gap-3' : 'space-y-3'}>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Map scope">
        {props.toolbar}
        <button type="button" aria-pressed={!!overview && !part} className={cn(button, overview && !part ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-ink')} onClick={() => changeScope({ kind: 'overview' })}>Overview</button>
        <select aria-label="Map part" value={part?.title ?? ''} onChange={(event) => changeScope(event.target.value ? { kind: 'part', title: event.target.value } : { kind: 'overview' })} className={cn('h-10 min-w-0 max-w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-ink sm:max-w-[240px]', focus)}>
          <option value="">Choose a part</option>
          {parts.map((item) => <option key={item.title} value={item.title}>{item.title} ({item.lines.length})</option>)}
        </select>
        <button type="button" aria-pressed={scope.kind === 'all' && !active} className={cn(button, scope.kind === 'all' && !active ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-ink')} onClick={() => changeScope({ kind: 'all' })}>All lines</button>
      </div>
      <div className={fill ? 'min-h-0 flex-1 overflow-y-auto' : undefined}>
        {overview ? (
          <NetworkOverview key={scopeKey} parts={parts} part={part} onPart={(title) => changeScope({ kind: 'part', title })} onLine={pickLine} />
        ) : (
          <TransitDrawing {...props} key={scopeKey} network={shown} height={Math.min(props.height ?? 520, Math.max(340, shown.height + 100))} focusLine={active?.feature.id} onLine={pickLine} toolbar={
            <div className="flex flex-wrap items-center gap-3">
              {active ? <button type="button" onClick={() => pickLine(undefined)} className={cn('min-h-9 rounded-md text-[12px] font-bold text-accent hover:underline', focus)}>{`← Back to ${part?.title ?? (scope.kind === 'overview' ? 'overview' : 'all lines')}`}</button> : null}
              <span className="text-[12px] text-muted" role="status">{active ? `${active.feature.title} · ` : part ? `${part.title} · ` : ''}{`${shown.lines.length} of ${network.lines.length} flows · ${shown.stations.length} stations`}</span>
            </div>
          } />
        )}
      </div>
    </div>
  );
}

/** Stations are keyboard-accessible buttons. Tracks only connect traced neighbours. */
function TransitDrawing({
  network,
  label,
  lens,
  selected,
  focusLine,
  onSelect,
  onLine,
  toolbar,
  height = 520,
  fill,
}: TransitMapProps) {
  const helpId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const camera = useCamera(network, viewport);
  const { view, box, smooth, setSmooth } = camera;
  const placed = useRef(false);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const byId = useMemo(() => new Map(network.stations.map((station) => [station.id, station])), [network]);
  const lineOf = useMemo(() => new Map(network.lines.map((line) => [line.feature.id, line])), [network]);
  const reached = useMemo(() => reachedStations(network, lens), [network, lens]);
  // Reading order for the keyboard: left to right, then top to bottom.
  const order = useMemo(() => [...network.stations].sort((a, b) => a.col - b.col || a.y - b.y), [network]);
  const current = selected && byId.has(selected) ? selected : order[0]?.id;

  // First view: everything in sight if it fits at a readable size, else from the left at that size.
  useEffect(() => {
    if (!box.width || placed.current) return;
    placed.current = true;
    const fit = camera.fitted();
    // Narrow screens start a little smaller, so more than one column shows.
    const least = box.width < 640 ? 0.8 : 0.9;
    camera.setView(fit.k >= least ? fit : { k: least, x: 16, y: Math.max(8, (box.height - network.height * least) / 2) });
  }, [box, camera, network.height]);
  // A newly picked line is framed whole; back to every line, the whole map.
  const lastLine = useRef(focusLine);
  useEffect(() => {
    if (!placed.current || lastLine.current === focusLine) return;
    lastLine.current = focusLine;
    const line = focusLine ? lineOf.get(focusLine) : undefined;
    const points = line ? line.visits.map((id) => byId.get(id)).filter((station): station is Station => !!station) : [];
    if (!points.length) return camera.fit();
    const [xs, ys] = [points.map((point) => point.x), points.map((point) => point.y)];
    camera.frame({ x: Math.min(...xs) - 60, y: Math.min(...ys) - 40, width: Math.max(...xs) - Math.min(...xs) + 120, height: Math.max(...ys) - Math.min(...ys) + 80 });
  }, [focusLine, lineOf, byId, camera]);
  // A newly picked station comes into sight.
  useEffect(() => {
    if (!placed.current || !selected) return;
    const station = byId.get(selected);
    if (station) camera.reveal(station.x, station.y);
  }, [selected, byId, camera.reveal]);

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = order.findIndex((station) => station.id === current);
    const moves: Record<string, number> = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: order.length - 1 };
    const to = moves[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = order[Math.max(0, Math.min(order.length - 1, to))];
    if (!next) return;
    onSelect(next.id);
    requestAnimationFrame(() => buttons.current.get(next.id)?.focus({ preventScroll: true }));
  };
  const onViewportKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === '+' || event.key === '=') camera.zoomBy(1.2);
    else if (event.key === '-' || event.key === '_') camera.zoomBy(1 / 1.2);
    else if (event.key === '0') camera.fit();
    else return;
    event.preventDefault();
  };

  const dim = (featureId: string) => focusLine !== undefined && focusLine !== featureId;
  // Where each line starts: its badge sits just before its first station.
  const starts = useMemo(() => {
    const seen = new Map<string, number>();
    return network.lines.flatMap((line) => {
      const first = line.visits[0] ? byId.get(line.visits[0]) : undefined;
      if (!first) return [];
      const nth = seen.get(first.id) ?? 0;
      seen.set(first.id, nth + 1);
      // The overview and flow picker hold the full list; badges must not spill off the canvas.
      if (nth >= 3) return [];
      return [{ line, x: first.x - 40 - nth * 28, y: first.y }];
    });
  }, [network, byId]);

  return (
    <div className={fill ? 'flex h-full min-h-0 flex-col' : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
        <ZoomControls k={view.k} onZoom={camera.zoomBy} onFit={camera.fit} fitLabel="Fit the visible map" />
      </div>
      <div
        ref={viewport}
        role="group"
        aria-roledescription="transit map"
        aria-label={label}
        aria-describedby={helpId}
        onKeyDown={onViewportKey}
        {...camera.handlers}
        className={cn('codedna-map-grid relative mt-3 cursor-grab touch-pan-y select-none overflow-hidden rounded-xl border border-line active:cursor-grabbing', fill && 'min-h-[240px] flex-1')}
        style={fill ? undefined : { height }}
      >
        <div className={cn('absolute left-0 top-0 origin-top-left', smooth && 'transition-transform duration-500 ease-[cubic-bezier(.22,.8,.3,1)]')} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: network.width, height: network.height }} onTransitionEnd={() => setSmooth(false)}>
          {network.zones.map((zone, index) => (
            <div key={zone.layer} aria-hidden="true" className={cn('absolute -left-[4000px] border-t border-dashed border-line', index % 2 === 1 && 'bg-white/[0.018]')} style={{ top: zone.top, height: zone.height, width: network.width + 8000 }} />
          ))}
          <svg className="absolute left-0 top-0 overflow-visible" width={network.width} height={network.height} aria-hidden="true">
            {network.tracks.flatMap((track) =>
              track.lines.map((id) => {
                const line = lineOf.get(id)!;
                const [a, b] = [byId.get(track.a)!, byId.get(track.b)!];
                // The stretch is reachable if any pass of this line along it is.
                const passes = line.visits.flatMap((to, at) => (at > 0 && [line.visits[at - 1], to].sort().join('|') === track.id ? [at] : []));
                const open = passes.some((at) => reachable(line, at, lens));
                const faded = dim(id) || !open || lens.kind === 'tests' || lens.kind === 'quality';
                return (
                  <path
                    key={`${track.id}-${id}`}
                    d={trackPath(a, b, track, lineOffset(track, id))}
                    fill="none"
                    stroke={`rgb(${line.color})`}
                    strokeWidth={focusLine === id ? 7 : 5.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={open ? undefined : '2 10'}
                    opacity={dim(id) ? 0.14 : !open ? 0.45 : faded ? 0.38 : 1}
                    className="transition-[opacity,stroke-width] duration-300"
                  />
                );
              }),
            )}
          </svg>
          {network.barriers.map((barrier, index) => {
            const block = lens.kind === 'access' ? lens.blocked.get(barrier.featureId) : undefined;
            const closing = block === barrier.item;
            const hidden = dim(barrier.featureId);
            return (
              <span
                key={`${barrier.featureId}-${barrier.item}-${index}`}
                aria-hidden="true"
                title={barrier.gate.unknown ? 'The database may check here too: CodeDNA can’t see it' : `${barrier.gate.label} ${barrier.gate.exit}`}
                className={cn(
                  'absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-[5px] border-2 transition-opacity duration-300',
                  barrier.gate.unknown ? 'h-5 w-5 border-dashed border-muted bg-bg text-muted' : closing ? 'h-8 w-8 border-danger bg-danger-soft text-danger' : 'h-6 w-6 border-warning bg-bg text-warning',
                  hidden && 'opacity-20',
                )}
                style={{ left: barrier.x, top: barrier.y }}
              >
                <Icon name={barrier.gate.unknown ? 'unknown' : 'lock'} className={closing ? 'h-4 w-4' : 'h-3 w-3'} />
              </span>
            );
          })}
          {starts.map(({ line, x, y }) => (
            <button
              key={line.feature.id}
              type="button"
              tabIndex={-1}
              onClick={() => onLine?.(line.feature.id)}
              title={`${line.feature.title}: show this line`}
              className={cn('absolute -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ring-code transition-opacity', dim(line.feature.id) && 'opacity-30')}
              style={{ left: x, top: y }}
            >
              <LineBadge line={line} />
            </button>
          ))}
          {network.stations.map((station) => {
            const count = network.lines.filter((line) => line.visits[0] === station.id).length;
            return count > 3 ? <span key={`more-${station.id}`} aria-hidden="true" title={`${count} flows start here. Find any flow in the overview.`} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-line bg-code px-1.5 py-1 font-mono text-[11px] text-muted" style={{ left: station.x - 124, top: station.y }}>{`+${count - 3}`}</span> : null;
          })}
          {order.map((station) => {
            const findings = lens.kind === 'quality' ? lens.findings.get(station.id) : undefined;
            const state = stationState(station);
            const interchange = station.lines.length > 1;
            const isSelected = station.id === selected;
            const faded = (focusLine !== undefined && !station.lines.includes(focusLine)) || (reached !== undefined && !reached.has(station.id));
            const span = (station.lines.length - 1) * LINE_GAP;
            const worst = findings?.some((finding) => finding.severity === 'high') ? 'high' : findings?.some((finding) => finding.severity === 'medium') ? 'medium' : 'low';
            const single = lineOf.get(station.lines[0]!)!;
            return (
              <button
                key={station.id}
                ref={(element) => {
                  if (element) buttons.current.set(station.id, element);
                  else buttons.current.delete(station.id);
                }}
                type="button"
                tabIndex={station.id === current ? 0 : -1}
                aria-current={isSelected ? 'location' : undefined}
                aria-label={stationLabel(network, station, lens, findings, reached)}
                onClick={() => onSelect(station.id)}
                onKeyDown={onKey}
                className={cn('group absolute flex w-[208px] -translate-x-1/2 flex-col items-center rounded-lg pb-1 text-center transition-opacity duration-300', faded && 'opacity-35', focus)}
                style={{ left: station.x, top: station.y - 13 - span / 2 }}
              >
                <span
                  className={cn(
                    'relative grid w-[26px] place-items-center border-[4px] bg-bg transition-transform group-hover:scale-110',
                    stationShape(station),
                    interchange ? 'border-ink' : '',
                    lens.kind === 'tests' && STATE_RING[state],
                    station.unknown && 'outline-dashed outline-2 outline-offset-2 outline-muted',
                    isSelected && 'ring-4 ring-accent ring-offset-2 ring-offset-code',
                  )}
                  style={{ height: 26 + span, ...(interchange || (lens.kind === 'tests' && state !== 'untested') ? {} : ({ borderColor: `rgb(${single.color})` } as CSSProperties)) }}
                >
                  {lens.kind === 'tests' && state !== 'untested' ? (
                    <span className={cn('absolute -right-3 -top-3 grid h-[18px] w-[18px] place-items-center rounded-full text-[11px] font-extrabold text-on-accent', state === 'failed' ? 'bg-danger' : state === 'warning' ? 'bg-warning' : 'bg-success')}>{state === 'failed' ? '✕' : state === 'warning' ? '!' : '✓'}</span>
                  ) : null}
                  {findings?.length ? <span className={cn('absolute -right-3.5 -top-3.5 grid h-[19px] min-w-[19px] place-items-center rounded-full px-1 text-[10.5px] font-extrabold text-on-accent', worst === 'high' ? 'bg-danger' : worst === 'medium' ? 'bg-warning' : 'bg-muted')}>{findings.length}</span> : null}
                  {station.unknown ? <span className="absolute -bottom-2.5 -right-3 grid h-4 w-4 place-items-center rounded-full border border-line bg-bg text-[10px] font-bold text-muted">?</span> : null}
                </span>
                <span className={cn('mt-2 line-clamp-2 rounded bg-code/95 px-1.5 py-0.5 text-[13.5px] font-bold leading-tight text-ink', isSelected && 'bg-accent text-on-accent')}>{station.label}</span>
                <span className="mt-0.5 max-w-full truncate rounded bg-code/95 px-1 font-mono text-[11px] text-muted">{station.layer === 'database' ? 'data' : station.path.split('/').pop()}</span>
              </button>
            );
          })}
        </div>
        {/* Zone names stay at the left edge while the map moves under them. */}
        {network.zones.map((zone) => (
          <span
            key={zone.layer}
            aria-hidden="true"
            className={cn('pointer-events-none absolute left-3 flex items-center gap-1.5 whitespace-nowrap rounded bg-code/85 px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-muted', smooth && 'transition-[top] duration-500 ease-[cubic-bezier(.22,.8,.3,1)]')}
            style={{ top: view.y + zone.top * view.k + 6 }}
          >
            <Icon name={LAYER_ICON[zone.layer]} className="h-3 w-3" />
            {LAYER_TEXT[zone.layer].label}
            {zone.rows === 0 ? <span className="font-medium normal-case tracking-normal">· nothing runs here</span> : null}
          </span>
        ))}
        {box.width && (view.x < -8 || view.y < -8 || view.x + network.width * view.k > box.width + 8 || view.y + network.height * view.k > box.height + 8) ? (
          <span className="pointer-events-none absolute bottom-3 right-3 rounded-lg border border-line bg-code/95 px-3 py-2 text-[11px] font-semibold text-muted">Drag to see more of this map</span>
        ) : null}
      </div>
      <p id={helpId} className={cn('mt-2 text-[12px] text-muted', fill && 'max-md:sr-only')}>
        Each coloured line is one flow; each station is a file or the data it saves. Lines join only where the traced code goes. Drag to move · Ctrl + scroll or + / − to zoom · Tab to a station, then ← → to walk.
      </p>
    </div>
  );
}
