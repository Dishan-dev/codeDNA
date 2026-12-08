'use client';
import { useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import { LAYER_TEXT } from '@/lib/flow-model';
import { partIcon } from '@/lib/flows';
import { ZONES, type NetLine, type NetworkPart } from '@/lib/network';
import { cn } from '@/lib/utils';
import { PartMap } from './part-map';
import { focus } from './ui';

/** A readable entry into a large graph. Counts describe real stations, not invented edges. */
export function NetworkOverview({ parts, part, onPart, onLine }: { parts: NetworkPart[]; part?: NetworkPart | undefined; onPart: (title: string) => void; onLine: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(12);
  const needle = query.trim().toLowerCase();
  const lines = (part ? part.lines : parts.flatMap((item) => item.lines)).filter((line) =>
    !needle || [line.feature.title, line.feature.page, line.feature.section, line.feature.area, ...line.visits].some((value) => value?.toLowerCase().includes(needle)),
  );
  const showFlows = !!part || !!needle;
  const total = showFlows ? lines.length : parts.length;
  const flowButton = (line: NetLine) => (
    <button type="button" onClick={() => onLine(line.feature.id)} className={cn('group flex min-h-[72px] w-full items-center gap-3 rounded-xl border border-line bg-surface p-4 text-left hover:border-accent/60', focus)}>
      <span aria-hidden="true" className="grid h-9 min-w-9 place-items-center rounded-full px-1 text-[12px] font-extrabold text-on-accent" style={{ background: `rgb(${line.color})` }}>{line.code}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold text-ink">{line.feature.title}</span>
        <span className="mt-1 block break-all text-[12px] text-muted">{line.feature.page ?? line.feature.area ?? 'Behind the scenes'}</span>
      </span>
      <Icon name="next" className="h-4 w-4 shrink-0 text-muted group-hover:text-accent" />
    </button>
  );
  return (
    <section aria-label={part ? `Flows in ${part.title}` : 'App map overview'} className="codedna-map-grid min-h-[360px] rounded-xl border border-line bg-code p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-lg">
          <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-accent">{part ? 'Choose a flow' : 'Explore by part'}</p>
          <h3 className="mt-2 text-xl font-extrabold text-ink">{part ? part.title : 'Start with the bigger picture'}</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{part ? `${part.lines.length} flows in this part. Pick one to follow its files without the other lines in the way.` : `${parts.length} parts of the app. Open a part or find a flow to see how it works, one readable map at a time.`}</p>
        </div>
        <input type="search" aria-label="Find a flow on the map" placeholder="Find a flow, page or file…" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(12); }} className={cn('h-11 w-full rounded-lg border border-line bg-bg px-3 text-[14px] text-ink placeholder:text-muted sm:max-w-[280px]', focus)} />
      </div>
      {showFlows ? (
        <>
          <p role="status" className="mt-5 text-[12px] text-muted">{`${lines.length} matching flow${lines.length === 1 ? '' : 's'}`}</p>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">{lines.slice(0, limit).map((line) => <li key={line.feature.id}>{flowButton(line)}</li>)}</ul>
          {!lines.length ? <p className="py-8 text-center text-[14px] text-muted">No matching flows. Try a different name or file.</p> : null}
        </>
      ) : (
        <>
        {parts.length > 1 ? <PartMap parts={parts} onPart={onPart} /> : null}
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {parts.slice(0, limit).map((item, index) => (
            <li key={item.title}>
              <button type="button" onClick={() => onPart(item.title)} className={cn('group relative flex h-full min-h-[220px] w-full flex-col overflow-hidden rounded-xl border border-line bg-surface p-5 text-left hover:border-accent/60', focus)}>
                <span aria-hidden="true" className="absolute inset-x-0 top-0 flex h-1">{[...new Set(item.lines.map((line) => line.color))].map((color) => <span key={color} className="flex-1" style={{ background: `rgb(${color})` }} />)}</span>
                <span className="flex w-full items-center gap-3">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-line bg-bg text-accent"><Icon name={partIcon(item.title)} className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1 text-[16px] font-extrabold text-ink">{item.title}</span>
                  <span aria-hidden="true" className="font-mono text-[11px] text-muted">{String(index + 1).padStart(2, '0')}</span>
                </span>
                <span className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
                  {ZONES.map((layer) => <span key={layer}>{item.stations.filter((station) => station.layer === layer).length} {LAYER_TEXT[layer].label.toLowerCase()} stations</span>)}
                </span>
                <span className="mt-3 line-clamp-2 text-[13px] leading-relaxed text-ink/80">{item.lines.slice(0, 3).map((line) => line.feature.title).join(' · ')}{item.lines.length > 3 ? '…' : ''}</span>
                <span className="mt-auto flex w-full items-center justify-between gap-2 pt-5 text-[12px] font-bold">
                  <span className="text-muted">{item.lines.length} {item.lines.length === 1 ? 'flow' : 'flows'} · {item.stations.length} {item.stations.length === 1 ? 'station' : 'stations'}</span>
                  <span className="flex items-center gap-1 text-accent">Explore part <Icon name="next" className="h-3.5 w-3.5" /></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
      {total > limit ? <button type="button" className={cn('mt-5 min-h-11 rounded-lg border border-line px-4 text-[13px] font-bold text-ink hover:border-accent/60', focus)} onClick={() => setLimit((value) => value + 12)}>{`Show more ${showFlows ? 'flows' : 'parts'} (${total - limit} remaining)`}</button> : null}
    </section>
  );
}
