'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from '@codedna/learn-ui';
import { LAYER_TEXT } from '@/lib/flow-model';
import type { NetLine, Network, Station } from '@/lib/network';
import { cn } from '@/lib/utils';
import { useRepo } from './repo-shell';
import { LAYER_ICON, LineBadge } from './transit-map';
import { focus } from './ui';

/** A tiny drawing of a piece of the map, for the key. */
function KeyArt({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 40 20" className="h-5 w-10 shrink-0 overflow-visible" aria-hidden="true">
      {children}
    </svg>
  );
}
const SKY = 'rgb(56 189 248)';
const PINK = 'rgb(244 114 182)';
const BG = 'rgb(var(--color-bg))';

/** How to read the map: the shapes, said once. */
export function MapKey() {
  const row = 'flex items-center gap-3 text-[13px] leading-snug text-muted';
  const track = <line x1="0" y1="10" x2="40" y2="10" stroke={SKY} strokeWidth="5" strokeLinecap="round" />;
  return (
    <div>
      <h2 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">How to read the map</h2>
      <ul className="mt-3 space-y-3">
        <li className={row}>
          <KeyArt>{track}</KeyArt>A line: one thing a person can do, start to end
        </li>
        <li className={row}>
          <KeyArt>
            {track}
            <circle cx="20" cy="10" r="7" fill={BG} stroke={SKY} strokeWidth="4" />
          </KeyArt>
          A screen in the browser
        </li>
        <li className={row}>
          <KeyArt>
            {track}
            <rect x="13" y="3" width="14" height="14" rx="3" fill={BG} stroke={SKY} strokeWidth="4" />
          </KeyArt>
          Code on the server
        </li>
        <li className={row}>
          <KeyArt>
            {track}
            <rect x="13" y="3" width="14" height="14" rx="7" ry="4.8" fill={BG} stroke={SKY} strokeWidth="4" />
          </KeyArt>
          Data the app reads or saves
        </li>
        <li className={row}>
          <KeyArt>
            <line x1="0" y1="7" x2="40" y2="7" stroke={SKY} strokeWidth="4.5" strokeLinecap="round" />
            <line x1="0" y1="14" x2="40" y2="14" stroke={PINK} strokeWidth="4.5" strokeLinecap="round" />
            <rect x="13" y="1" width="14" height="19" rx="7" fill={BG} stroke="rgb(var(--color-ink))" strokeWidth="4" />
          </KeyArt>
          An interchange: a file several flows share
        </li>
        <li className={row}>
          <KeyArt>
            {track}
            <rect x="12" y="2" width="16" height="16" rx="3" fill={BG} stroke="rgb(var(--color-warning))" strokeWidth="2.5" />
            <path d="M17 10h6v5h-6zM18.2 10V8.4a1.8 1.8 0 0 1 3.6 0V10" fill="none" stroke="rgb(var(--color-warning))" strokeWidth="1.4" />
          </KeyArt>
          A check: sign-in or permission, where it runs
        </li>
        <li className={row}>
          <KeyArt>
            <circle cx="20" cy="10" r="8" fill="none" stroke="rgb(var(--color-muted))" strokeWidth="1.5" strokeDasharray="3 3" />
            <text x="20" y="14" textAnchor="middle" fontSize="11" fontWeight="700" fill="rgb(var(--color-muted))">
              ?
            </text>
          </KeyArt>
          Unknown: decided while the app runs
        </li>
      </ul>
    </div>
  );
}

/** One station: what it is, the file, and every line that stops there. */
export function StationInfo({ network, station, children, lineExtra }: { network: Network; station: Station; children?: ReactNode; lineExtra?: (line: NetLine) => ReactNode }) {
  const { bundle, base } = useRepo();
  const lines = station.lines.map((id) => network.lines.find((line) => line.feature.id === id)!);
  const filePath = station.layer !== 'database' ? station.path.split('/').map(encodeURIComponent).join('/') : undefined;
  return (
    <div className="space-y-4">
      <div>
        <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">
          <Icon name={LAYER_ICON[station.layer]} className="h-3.5 w-3.5" />
          {LAYER_TEXT[station.layer].label}
          {lines.length > 1 ? <span className="rounded bg-ink px-1.5 py-px text-[10px] text-bg">Interchange</span> : null}
        </p>
        <h2 className="mt-1.5 text-[22px] font-extrabold leading-tight text-ink">{station.label}</h2>
        <p className="mt-1 text-[13px] text-muted">
          {station.layer === 'database' ? (
            <>
              {'Read or saved in '}
              <span className="font-mono">{station.path}</span>
            </>
          ) : (
            <span className="font-mono">{station.path}</span>
          )}
          {filePath ? (
            <>
              {' · '}
              <Link href={`${base}/file/${filePath}`} className={cn('text-accent underline-offset-4 hover:underline', focus)}>
                About this file
              </Link>
            </>
          ) : null}
        </p>
        <p className="mt-1 text-[12.5px] text-muted">{LAYER_TEXT[station.layer].about}</p>
      </div>
      {station.unknown ? (
        <p className="flex items-start gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-[13px] text-muted">
          <Icon name="unknown" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {`Unknown: CodeDNA couldn’t see ${station.unknown === 1 ? 'one part' : `${station.unknown} parts`} here, because it’s decided while the app runs.`}
        </p>
      ) : null}
      {children}
      <div>
        <h3 className="text-[12px] font-bold text-muted">{lines.length === 1 ? 'The line that stops here' : `${lines.length} lines stop here`}</h3>
        <ul className="mt-2 space-y-1.5">
          {lines.map((line) => (
            <li key={line.feature.id}>
              <Link href={`${base}/flow/${bundle.slugs[line.feature.id]}`} className={cn('flex items-center gap-2.5 rounded-lg border border-line bg-surface-2/50 px-2.5 py-2 text-[14px] font-semibold text-ink hover:border-accent/60', focus)}>
                <LineBadge line={line} />
                <span className="min-w-0 flex-1 truncate">{line.feature.title}</span>
                {lineExtra?.(line)}
                <Icon name="next" className="h-4 w-4 shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** One line, station by station: the same route as the map, in order, for every reader. */
export function LineRoute({ network, line, onStation, onExplore }: { network: Network; line: NetLine; onStation: (id: string) => void; /** Called as the link to the flow is followed (to keep full screen on). */ onExplore?: () => void }) {
  const { bundle, base } = useRepo();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <LineBadge line={line} size="lg" />
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">Line</p>
          <h2 className="truncate text-[20px] font-extrabold leading-tight text-ink">{line.feature.title}</h2>
        </div>
      </div>
      <ol aria-label={`Stations on ${line.feature.title}`} className="relative ml-3 border-l-[5px] pl-5" style={{ borderColor: `rgb(${line.color})` }}>
        {line.visits.map((id, at) => {
          const station = network.stations.find((item) => item.id === id)!;
          return (
            <li key={`${id}-${at}`} className="relative py-1">
              <span className="absolute -left-[33px] top-2.5 h-3.5 w-3.5 rounded-full border-[3px] border-ink bg-bg" aria-hidden="true" />
              <button type="button" onClick={() => onStation(id)} className={cn('text-left text-[13.5px] font-semibold text-ink hover:text-accent', focus)}>
                {station.label}
              </button>
              <span className="ml-2 text-[11.5px] text-muted">{LAYER_TEXT[station.layer].label}</span>
            </li>
          );
        })}
      </ol>
      <Link href={`${base}/flow/${bundle.slugs[line.feature.id]}`} {...(onExplore ? { onClick: onExplore } : {})} className={cn('inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-accent px-3.5 text-[14px] font-bold text-on-accent hover:brightness-110', focus)}>
        Explore this flow
        <Icon name="next" className="h-4 w-4" />
      </Link>
    </div>
  );
}
