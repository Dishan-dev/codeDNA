'use client';
import { useMemo, useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import { LAYER_TEXT, type Layer } from '@/lib/flow-model';
import { partHue, partIcon } from '@/lib/flows';
import { partMap, ZONES, type NetworkPart } from '@/lib/network';
import { cn } from '@/lib/utils';
import { focus } from './ui';

/** Station shapes shared with the detailed map: a screen is round, server code square, data an oval. */
const NAMES = 184;
const STATION = 30;

export const LAYER_SHAPE: Record<Layer, string> = { screen: 'rounded-full', server: 'rounded-[6px]', database: '[border-radius:50%/34%]' };

/**
 * The big picture in the detailed map's own style: one coloured line per part running through the
 * Screen, Server and Database zones, a station per zone with how many files it stands for, and
 * interchanges where parts share a file. Choosing a line opens that part's map.
 */
export function PartMap({ parts, onPart }: { parts: NetworkPart[]; onPart: (title: string) => void }) {
  const map = useMemo(() => partMap(parts), [parts]);
  const [hover, setHover] = useState<string | null>(null);
  const hue = (title: string) => `rgb(${partHue(parts, title)})`;
  // Names keep a fixed column; the three zones share the rest, with stations a fixed step apart.
  const column = (index: number, plus = 0) => `calc(${NAMES}px + (100% - ${NAMES}px) * ${index / ZONES.length} + ${plus}px)`;
  const station = (layer: Layer, plus = 0) => column(ZONES.indexOf(layer), STATION + plus);
  const changeAt = (item: { layer: Layer; slot: number }) => station(item.layer, 30 + item.slot * 22);
  const lit = (titles: readonly string[]) => !hover || titles.includes(hover);
  const shared = (title: string) => map.interchanges.filter((item) => item.parts.includes(title)).map((item) => item.n);
  const height = map.height + 8;

  return (
    <figure className="mt-6">
      <div role="group" aria-label={`Map of ${parts.length} parts across screen, server and database`} className="codedna-map-grid overflow-x-auto rounded-xl border border-line" onMouseLeave={() => setHover(null)}>
        <div className="relative min-w-[520px]" style={{ height }}>
          {ZONES.map((layer, index) => (
            <div key={layer} aria-hidden="true" className={cn('absolute bottom-0 top-0 border-l border-dashed border-line', index % 2 === 0 && 'bg-white/[0.018]')} style={{ left: column(index), width: `calc((100% - ${NAMES}px) / ${ZONES.length})` }}>
              <span className="absolute left-2 top-3 flex items-center gap-1.5 whitespace-nowrap rounded bg-code/85 px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-muted">
                <Icon name={layer} className="h-3 w-3" />
                {LAYER_TEXT[layer].label}
              </span>
            </div>
          ))}

          {map.interchanges.map((item) => (
            <span key={`link-${item.id}`} aria-hidden="true" className={cn('absolute w-[3px] -translate-x-1/2 bg-ink/70 transition-opacity duration-300', !lit(item.parts) && 'opacity-15')} style={{ left: changeAt(item), top: Math.min(...item.ys), height: Math.max(...item.ys) - Math.min(...item.ys) }} />
          ))}
          {map.rows.map((row) => {
            const used = ZONES.filter((layer) => row.counts[layer] > 0);
            const first = ZONES.indexOf(used[0] ?? 'screen');
            const last = ZONES.indexOf(used.at(-1) ?? 'screen');
            return <span key={`track-${row.title}`} aria-hidden="true" className={cn('absolute h-[5.5px] -translate-y-1/2 rounded-full transition-opacity duration-300', !lit([row.title]) && 'opacity-15')} style={{ left: column(first, STATION - 22), right: `calc((100% - ${NAMES}px) * ${(ZONES.length - 1 - last) / ZONES.length} + 10px)`, top: row.y, background: hue(row.title) }} />;
          })}

          {map.rows.map((row) => {
            const joins = shared(row.title);
            return (
              <button
                key={row.title}
                type="button"
                aria-label={`${row.title}: ${row.flows} ${row.flows === 1 ? 'flow' : 'flows'}, ${ZONES.map((layer) => `${row.counts[layer]} ${LAYER_TEXT[layer].label.toLowerCase()}`).join(', ')}${joins.length ? `, shares files ${joins.join(', ')}` : ''}. Open this part.`}
                onClick={() => onPart(row.title)}
                onMouseEnter={() => setHover(row.title)}
                onFocus={() => setHover(row.title)}
                onBlur={() => setHover(null)}
                className={cn('group absolute inset-x-1.5 flex items-center gap-2.5 rounded-lg px-2 text-left transition-opacity duration-300 hover:bg-white/[0.03]', !lit([row.title]) && 'opacity-35', focus)}
                style={{ top: row.y - 22, height: 44 }}
              >
                <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-on-accent ring-4 ring-code transition-transform group-hover:scale-110" style={{ background: hue(row.title) }}>
                  <Icon name={partIcon(row.title)} className="h-4 w-4" />
                </span>
                <span className="min-w-0 rounded bg-code/95 px-1.5 py-0.5" style={{ maxWidth: NAMES - 62 }}>
                  <span className="block truncate text-[13.5px] font-bold leading-tight text-ink">{row.title}</span>
                  <span className="block font-mono text-[11px] text-muted">{`${row.flows} ${row.flows === 1 ? 'flow' : 'flows'}`}</span>
                </span>
              </button>
            );
          })}

          {map.rows.flatMap((row) =>
            ZONES.filter((layer) => row.counts[layer] > 0).map((layer) => (
              <span
                key={`${row.title}-${layer}`}
                aria-hidden="true"
                title={`${row.counts[layer]} ${LAYER_TEXT[layer].label.toLowerCase()} ${row.counts[layer] === 1 ? 'file' : 'files'} in ${row.title}`}
                className={cn('pointer-events-none absolute grid h-[26px] min-w-[26px] -translate-x-1/2 -translate-y-1/2 place-items-center border-[4px] bg-bg px-0.5 font-mono text-[10.5px] font-extrabold text-ink transition-opacity duration-300', LAYER_SHAPE[layer], !lit([row.title]) && 'opacity-35')}
                style={{ left: station(layer), top: row.y, borderColor: hue(row.title) }}
              >
                {row.counts[layer]}
              </span>
            )),
          )}

          {map.interchanges.map((item) => (
            <div key={item.id} aria-hidden="true" className={cn('pointer-events-none transition-opacity duration-300', !lit(item.parts) && 'opacity-15')}>
              {item.ys.map((y) => (
                <span key={y} className={cn('absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 border-[4px] border-ink bg-bg', LAYER_SHAPE[item.layer])} style={{ left: changeAt(item), top: y }} />
              ))}
              <span className="absolute -translate-x-1/2 rounded bg-code/95 px-1 font-mono text-[10.5px] font-bold text-ink" style={{ left: changeAt(item), top: Math.min(...item.ys) - 27 }}>{item.n}</span>
            </div>
          ))}
        </div>
      </div>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-muted">
        {ZONES.map((layer) => (
          <span key={layer} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('h-4 w-4 border-[3px] border-muted bg-bg', LAYER_SHAPE[layer])} />
            {`${LAYER_TEXT[layer].label} files, counted`}
          </span>
        ))}
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="h-3.5 w-3.5 rounded-full border-[3px] border-ink bg-bg" />
          A file several parts share
        </span>
        <span className="text-ink/80">Choose a line to open its part.</span>
      </figcaption>

      {map.interchanges.length ? (
        <ol aria-label="Shared files" className="mt-3 grid gap-2 sm:grid-cols-2">
          {map.interchanges.map((item) => (
            <li key={item.id} className={cn('flex min-w-0 items-start gap-2.5 rounded-lg border border-line bg-surface/60 px-3 py-2 transition-opacity duration-300', !lit(item.parts) && 'opacity-40')}>
              <span aria-hidden="true" className={cn('mt-0.5 grid h-[22px] min-w-[22px] place-items-center border-[3px] border-ink bg-bg font-mono text-[10.5px] font-extrabold text-ink', LAYER_SHAPE[item.layer])}>{item.n}</span>
              <span className="min-w-0 flex-1 text-[12px]">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-bold text-ink">{item.label}</span>
                  <span className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-muted">{LAYER_TEXT[item.layer].label}</span>
                </span>
                <span className="mt-0.5 block truncate font-mono text-[11px] text-muted" title={item.path}>{item.path}</span>
                <span className="mt-1 flex flex-wrap gap-1">
                  {item.parts.map((title) => (
                    <span key={title} className="flex items-center gap-1 rounded-full border border-line px-1.5 py-px text-[11px] text-ink/85">
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: hue(title) }} />
                      {title}
                    </span>
                  ))}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </figure>
  );
}
