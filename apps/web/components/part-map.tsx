'use client';
import { useMemo, useState } from 'react';
import { LAYER_TEXT } from '@/lib/flow-model';
import { partHue } from '@/lib/flows';
import { PART_MAP, partMap, ZONES, type NetworkPart } from '@/lib/network';

/**
 * The big picture: one coloured line per part running through the Screen, Server and Database
 * zones, a station per zone saying how many files it stands for, and numbered interchanges where
 * parts share a file. Choosing a line opens that part's detailed map.
 */
export function PartMap({ parts, onPart }: { parts: NetworkPart[]; onPart: (title: string) => void }) {
  const map = useMemo(() => partMap(parts), [parts]);
  const [hover, setHover] = useState<string | null>(null);
  const lit = (title: string) => !hover || hover === title;
  const hue = (title: string) => `rgb(${partHue(parts, title)})`;
  const shared = (title: string) => map.interchanges.filter((item) => item.parts.includes(title)).map((item) => item.n);

  return (
    <figure className="mt-6">
      <div className="overflow-x-auto rounded-xl border border-line bg-bg/60">
        <svg role="group" aria-label={`Map of ${parts.length} parts across screen, server and database`} viewBox={`0 0 ${map.width} ${map.height}`} className="block h-auto min-w-[480px] w-full" onMouseLeave={() => setHover(null)}>
          {ZONES.map((layer) => (
            <g key={layer} aria-hidden="true">
              <rect x={map.zoneX[layer] - 40} y={14} width={layer === 'database' ? PART_MAP.room + 40 : PART_MAP.zone - 10} height={map.height - 22} rx={10} className="fill-surface/40" />
              <text x={map.zoneX[layer] - 28} y={36} className="fill-muted text-[11px] font-extrabold uppercase tracking-[0.14em]">{LAYER_TEXT[layer].label}</text>
            </g>
          ))}

          {map.interchanges.map((item) => {
            const top = Math.min(...item.ys);
            const bottom = Math.max(...item.ys);
            const on = !hover || item.parts.includes(hover);
            return (
              <g key={item.id} aria-hidden="true" opacity={on ? 1 : 0.15}>
                <line x1={item.x} x2={item.x} y1={top} y2={bottom} strokeWidth={2} strokeDasharray="3 4" className="stroke-muted" />
              </g>
            );
          })}

          {map.rows.map((row) => {
            const color = hue(row.title);
            const joins = shared(row.title);
            return (
              <g
                key={row.title}
                role="button"
                tabIndex={0}
                aria-label={`${row.title}: ${row.flows} ${row.flows === 1 ? 'flow' : 'flows'}, ${ZONES.map((layer) => `${row.counts[layer]} ${LAYER_TEXT[layer].label.toLowerCase()}`).join(', ')}${joins.length ? `, shares files ${joins.join(', ')}` : ''}. Open this part.`}
                className="cursor-pointer outline-none [&:focus-visible_.halo]:opacity-100"
                opacity={lit(row.title) ? 1 : 0.25}
                onClick={() => onPart(row.title)}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPart(row.title); } }}
                onMouseEnter={() => setHover(row.title)}
                onFocus={() => setHover(row.title)}
                onBlur={() => setHover(null)}
              >
                <rect x={8} y={row.y - 24} width={map.width - 16} height={48} rx={10} className="halo fill-transparent stroke-accent opacity-0" strokeWidth={2} />
                <rect x={8} y={row.y - 24} width={map.width - 16} height={48} fill="transparent" />
                <text x={20} y={row.y - 3} className="fill-ink text-[14px] font-extrabold">{row.title.length > 17 ? `${row.title.slice(0, 16)}…` : row.title}</text>
                <text x={20} y={row.y + 14} className="fill-muted text-[11px]">{`${row.flows} ${row.flows === 1 ? 'flow' : 'flows'}`}</text>
                <line x1={row.from} x2={row.to} y1={row.y} y2={row.y} stroke={color} strokeWidth={8} strokeLinecap="round" />
                {ZONES.filter((layer) => row.counts[layer] > 0).map((layer) => (
                  <g key={layer}>
                    <rect x={map.zoneX[layer] - 18} y={row.y - 11} width={36} height={22} rx={11} className="fill-bg" stroke={color} strokeWidth={3} />
                    <text x={map.zoneX[layer]} y={row.y + 4} textAnchor="middle" className="fill-ink font-mono text-[11px] font-bold">{row.counts[layer]}</text>
                  </g>
                ))}
              </g>
            );
          })}

          {map.interchanges.map((item) => {
            const on = !hover || item.parts.includes(hover);
            return (
              <g key={item.id} aria-hidden="true" opacity={on ? 1 : 0.15} className="pointer-events-none">
                {item.ys.map((y) => <circle key={y} cx={item.x} cy={y} r={7} className="fill-bg stroke-ink" strokeWidth={2.5} />)}
                <text x={item.x} y={Math.min(...item.ys) - 13} textAnchor="middle" className="fill-ink font-mono text-[10px] font-bold">{item.n}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-2 text-[12px] text-muted">
        <span className="flex items-center gap-2">
          <svg aria-hidden="true" width="36" height="14"><rect x="8" y="1" width="20" height="12" rx="6" className="fill-bg stroke-muted" strokeWidth="2" /></svg>
          Files the part uses in that zone
        </span>
        <span className="flex items-center gap-2">
          <svg aria-hidden="true" width="16" height="16"><circle cx="8" cy="8" r="5.5" className="fill-bg stroke-ink" strokeWidth="2" /></svg>
          A file several parts share
        </span>
        <span>Choose a line to open its part.</span>
      </figcaption>
      {map.interchanges.length ? (
        <ol aria-label="Shared files" className="mt-3 grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2">
          {map.interchanges.map((item) => (
            <li key={item.id} className="flex min-w-0 gap-2">
              <span className="font-mono font-bold text-ink">{item.n}</span>
              <span className="min-w-0">
                <span className="font-bold text-ink">{item.label}</span>
                <span className="text-muted">{` · ${LAYER_TEXT[item.layer].label.toLowerCase()} · ${item.parts.join(', ')}`}</span>
                <span className="block truncate font-mono text-[11px] text-muted" title={item.path}>{item.path}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </figure>
  );
}
