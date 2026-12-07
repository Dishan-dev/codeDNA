'use client';
import NextLink from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { CodePanel, Icon, STAGES, type Choices, type IconName } from '@codedna/learn-ui';
import { CONFIDENCE_LABELS, type DataItem, type DataSource, type Feature, type Step } from '@codedna/shared';
import { fitView, forksOf, GAP, holderOf, layoutFlow, revealView, type Detail, type Fork, type FlowMap, type MapEdge, type MapNode } from '@/lib/flow-explorer';
import { LAYER_TEXT, type FlowTrip, type Layer, type TripGate, type TripItem, type TripStop } from '@/lib/flow-model';
import { cn } from '@/lib/utils';
import { useReducedMotion } from './flow-strip';
import { Glossed } from './glossary';
import { HEALTH, HealthLight, type Health } from './home';
import { focus } from './ui';

/** What the inspector shows: a traced step, or the code behind a gate. */
export type Shown = TripGate['step'];

const LAYER_ICON: Record<Layer, IconName> = { screen: 'screen', server: 'server', database: 'database' };
const STOP_HEALTH = { passed: 'works', failed: 'broken', warning: 'look', untested: 'untested' } as const satisfies Record<TripStop['state'], Health>;
const SOURCE_TEXT: Record<DataSource, string> = { form: 'from the form', url: 'from the address', body: 'in the request', props: 'from props', args: 'passed in', db: 'from the database' };
/** Each layer keeps one shape, so Screen, Server and Database read apart without colour. */
const LAYER_SHAPE: Record<Layer, string> = {
  screen: 'rounded-xl',
  server: 'rounded-md',
  database: '[border-radius:50%/16px]',
};
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 1.6;

const stepsOf = (item: TripItem): Shown[] => (item.type === 'gate' ? [item.step] : item.steps);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const itemName = (item: TripItem) => (item.type === 'gate' ? item.label : item.purpose);

/** Text with `code names` shown as code (for places where glossary buttons can't go, like inside a button). */
function CodeText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`\n]+`)/g).map((part, index) =>
        part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
          <code key={index} className="font-mono text-[0.9em]">
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** A small data name on an arrow or in the inspector. */
function Chip({ children, tested }: { children: ReactNode; tested?: boolean }) {
  return <span className={cn('inline-block max-w-full truncate rounded-full border px-1.5 py-px font-mono text-[10.5px] leading-[15px]', tested ? 'border-success/40 bg-success-soft text-success' : 'border-line bg-bg text-ink')}>{children}</span>;
}

/** The words and data on one arrow, drawn in the gap between two columns. */
function EdgeLabel({ edge, detail }: { edge: MapEdge; detail: Detail }) {
  const fields = edge.data?.fields ?? [];
  const tested = edge.data?.tested ?? [];
  const verb = edge.label?.split(/[:·]/)[0]?.trim();
  if (detail === 'overview' && !fields.length && !tested.length) return null;
  if (!verb && !fields.length && !tested.length) return null;
  const shown = fields.slice(0, detail === 'overview' ? 3 : 5);
  const hidden = fields.length - shown.length + (edge.data?.more ? 1 : 0);
  return (
    <div className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 text-center" style={{ left: edge.mid.x, top: edge.mid.y, maxWidth: GAP - 12 }} data-edge-label>
      {verb && (detail === 'detail' || !fields.length) ? <span className="rounded bg-bg/90 px-1 text-[10.5px] leading-4 text-muted">{verb}</span> : null}
      {shown.map((name) => (
        <Chip key={name}>{name}</Chip>
      ))}
      {hidden > 0 ? <span className="text-[10.5px] text-muted">{`and ${hidden === 1 && edge.data?.more && fields.length === shown.length ? 'more' : `${hidden} more`}`}</span> : null}
      {tested.length ? (
        <>
          <span className="mt-0.5 rounded bg-bg/90 px-1 text-[10px] leading-4 text-success">the test sent</span>
          {tested.slice(0, 3).map((name) => (
            <Chip key={`t-${name}`} tested>
              {name}
            </Chip>
          ))}
        </>
      ) : null}
    </div>
  );
}

/** The way below a node to the other side of a branch: a gate's exit, or "Other way: …". */
function ForkStub({ node, forks, onChoose, onSelect }: { node: MapNode; forks: Fork[]; onChoose: (fork: Fork, outcomeId: string) => void; onSelect: () => void }) {
  const gate = node.item.type === 'gate' ? node.item : undefined;
  const others = forks.flatMap((fork) => fork.ways.filter((way) => !way.chosen).map((way) => ({ fork, way })));
  if (!gate && !others.length) return null;
  const pill = 'block w-full truncate rounded-full border border-dashed bg-bg px-2.5 py-1 text-left text-[11.5px]';
  let content: ReactNode;
  const fork = forks[0];
  if (gate) {
    // A gate's other way is its exit; once the exit is shown, the same place leads back.
    const chosen = fork?.ways.find((way) => way.chosen);
    const target = fork && (chosen?.usual ? fork.ways.find((way) => !way.usual) : fork.ways.find((way) => way.usual));
    content =
      gate.unknown || !fork || !target ? (
        <span title={gate.exit} className={cn(pill, gate.unknown ? 'border-line text-muted' : 'border-warning/50 text-warning')}>{gate.exit}</span>
      ) : (
        <button type="button" tabIndex={-1} onClick={() => onChoose(fork, target.outcomeId)} title={chosen?.usual ? `Show what happens when the check fails: ${gate.exit}` : 'Back to the way most of the code takes'} className={cn(pill, 'border-warning/50 text-warning hover:border-warning', focus)}>
          {chosen?.usual ? gate.exit : 'Back to the usual way'}
        </button>
      );
  } else if (others.length > 1)
    content = (
      <button type="button" tabIndex={-1} onClick={onSelect} className={cn(pill, 'border-line text-muted hover:border-accent/60 hover:text-ink', focus)}>
        {`${others.length} other ways the code can go`}
      </button>
    );
  else {
    const { fork: only, way } = others[0]!;
    content = (
      <button type="button" tabIndex={-1} onClick={() => onChoose(only, way.outcomeId)} title={`If ${only.condition} is ${way.label.toLowerCase()}: ${way.next?.title ?? 'it carries on'}`} className={cn(pill, 'border-line text-muted hover:border-accent/60 hover:text-ink', focus)}>
        {`Other way: ${way.next?.title ?? way.label}`}
      </button>
    );
  }
  return (
    <div className="absolute" style={{ left: node.x + 8, top: node.y + node.h + 12, width: node.w - 16 }}>
      <span className="absolute -top-3 left-4 h-3 border-l border-dashed border-white/25" aria-hidden="true" />
      {content}
    </div>
  );
}

function NodeBody({ node, detail, forks }: { node: MapNode; detail: Detail; forks: Fork[] | undefined }) {
  const item = node.item;
  if (item.type === 'gate')
    return (
      <>
        <span className="flex items-center gap-2">
          <span className={cn('grid h-6 w-6 shrink-0 rotate-45 place-items-center rounded-[5px] border', item.unknown ? 'border-dashed border-line' : 'border-warning/60 bg-bg text-warning')} aria-hidden="true">
            <Icon name={item.unknown ? 'unknown' : 'lock'} className="h-3 w-3 -rotate-45" />
          </span>
          <span className={cn('text-[10.5px] font-semibold uppercase tracking-[0.1em]', item.unknown ? 'text-muted' : 'text-warning')}>{item.unknown ? 'Can’t see' : 'Check'}</span>
        </span>
        <span className="mt-1.5 block truncate text-[14.5px] font-bold text-ink">{item.label}</span>
        {detail === 'detail' ? item.unknown ? <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">The database may check too</span> : item.condition ? <code className="mt-0.5 block truncate font-mono text-[11.5px] text-muted">{`if (${item.condition})`}</code> : null : null}
        {detail === 'detail' && item.where ? <span className="block truncate text-[11px] text-muted">{item.where}</span> : null}
      </>
    );
  const health = STOP_HEALTH[item.state];
  return (
    <>
      <span className="flex items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[3px] border-[rgb(var(--line))] bg-code text-ink" aria-hidden="true">
          <Icon name={item.returning ? 'back' : LAYER_ICON[item.layer]} className="h-3.5 w-3.5" />
        </span>
        <span className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-muted">{LAYER_TEXT[item.layer].label}</span>
        <span className="ml-auto flex items-center gap-1.5">
          {item.unknown ? <Icon name="unknown" className="h-3.5 w-3.5 text-muted" /> : null}
          {forks?.length ? <Icon name="branch" className="h-3.5 w-3.5 text-muted" /> : null}
          <HealthLight health={health} />
        </span>
      </span>
      <span className={cn('mt-1.5 block text-[14.5px] font-bold leading-snug text-ink', detail === 'detail' ? 'line-clamp-2' : 'truncate')}>{item.purpose}</span>
      {detail === 'detail' ? (
        <>
          <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">{item.path}</span>
          <span className={cn('mt-1 flex-wrap gap-x-2 text-[11px] text-muted', item.layer === 'database' ? 'hidden' : 'flex')}>
            <span>{plural(item.steps.length, 'step')}</span>
            {item.unknown ? <span>{`${plural(item.unknown, 'unknown part')}`}</span> : null}
            {item.state !== 'untested' ? <span className={HEALTH[health].text}>{HEALTH[health].label}</span> : null}
          </span>
        </>
      ) : null}
    </>
  );
}

function nodeLabel(node: MapNode, count: number, forks: Fork[] | undefined) {
  const item = node.item;
  const position = `${node.index + 1} of ${count}. `;
  if (item.type === 'gate') return [position, item.unknown ? 'Can’t see: ' : 'Check: ', item.label, item.condition ? ` if (${item.condition}).` : '.', ` ${item.exit}.`].join('');
  const health = HEALTH[STOP_HEALTH[item.state]].label;
  return [position, `${LAYER_TEXT[item.layer].label}: ${item.purpose}.`, item.layer === 'database' ? '' : ` ${item.path}.`, ` ${health}.`, item.unknown ? ` ${plural(item.unknown, 'unknown part')}.` : '', forks?.length ? ' The code can go another way here.' : ''].join('');
}

/** One stop or gate on the map. */
function MapNodeView({ node, count, detail, selected, forks, onSelect, onKey, buttonRef, ahead = false }: { node: MapNode; count: number; detail: Detail; selected: boolean; forks: Fork[] | undefined; ahead?: boolean; onSelect: () => void; onKey: (event: KeyboardEvent<HTMLButtonElement>) => void; buttonRef: (element: HTMLButtonElement | null) => void }) {
  const item = node.item;
  const tone =
    item.type === 'gate'
      ? item.unknown
        ? 'border-dashed border-muted/60 bg-code'
        : 'border-warning bg-warning-soft'
      : cn(
          'codedna-strip bg-surface',
          item.state === 'failed' ? 'border-danger' : item.state === 'passed' ? 'border-success/60' : item.state === 'warning' ? 'border-warning/70' : 'border-line',
          item.unknown && item.state === 'untested' && 'border-dashed border-muted/60',
        );
  return (
    <button
      ref={buttonRef}
      type="button"
      id={`map-${item.id}`}
      tabIndex={selected ? 0 : -1}
      aria-current={selected ? 'step' : undefined}
      aria-label={`${nodeLabel(node, count, forks)}${ahead ? ' The run hasn’t reached it.' : ''}`}
      onClick={onSelect}
      onKeyDown={onKey}
      className={cn(
        'absolute border-2 py-2.5 pl-4 pr-3 text-left transition-[box-shadow,border-color,transform] duration-200',
        item.type === 'gate' ? 'rounded-[18px]' : LAYER_SHAPE[item.layer],
        item.type === 'stop' && item.layer === 'database' && 'px-5 py-3',
        tone,
        selected ? 'z-10 shadow-lift ring-[3px] ring-accent ring-offset-2 ring-offset-code' : 'hover:-translate-y-0.5 hover:border-muted',
        ahead && !selected && 'opacity-40',
        focus,
      )}
      style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
    >
      <NodeBody node={node} detail={detail} forks={forks} />
    </button>
  );
}

/** The data names that travel along an arrow, moving once when the walk crosses it. */
function Traveller({ edge, play }: { edge: MapEdge; play: number }) {
  const names = [...(edge.data?.tested?.length ? edge.data.tested : edge.data?.fields ?? [])].slice(0, 3);
  if (!names.length) return null;
  return (
    <span key={play} aria-hidden="true" className="codedna-travel pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-full border border-success/50 bg-success-soft px-2 py-0.5 font-mono text-[10.5px] text-success shadow-card" style={{ offsetPath: `path('${edge.d}')` }}>
      {names.join(' · ')}
    </span>
  );
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={cn('grid h-8 min-w-8 place-items-center rounded-lg px-2 text-[13px] font-medium text-muted hover:bg-surface-2 hover:text-ink', focus)}>
      {children}
    </button>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; hint: string }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={value === option.id} title={option.hint} onClick={() => onChange(option.id)} className={cn('rounded-md px-3 py-1.5 text-[13px] font-bold transition-colors', value === option.id ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink', focus)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A setting kept in this browser. */
export function useStored<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    const saved = window.localStorage.getItem(key) as T | null;
    if (saved && allowed.includes(saved)) setValue(saved);
  }, [key]);
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Private windows may refuse; the choice still holds for this visit.
      }
    },
    [key],
  );
  return [value, set];
}

function DataList({ title, items }: { title: string; items: DataItem[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-[12px] font-medium text-muted">{title}</p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {items.map((item, index) => (
          <li key={`${item.name}-${index}`} className="inline-flex items-center gap-1 text-[12px] text-muted">
            <Chip>{item.name === '…' ? 'more' : item.name}</Chip>
            <span>{item.name === '…' ? 'CodeDNA couldn’t follow' : SOURCE_TEXT[item.from]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "This is where the code decides": each way, the one shown, and a button to see the other. */
function ForkChooser({ fork, onChoose }: { fork: Fork; onChoose: (fork: Fork, outcomeId: string) => void }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-3">
      <p className="flex items-center gap-2 text-[13px] text-ink">
        <Icon name="branch" className="h-3.5 w-3.5 text-muted" />
        <span>
          The code decides which way here: <code className="font-mono text-[12.5px]">{`if (${fork.condition})`}</code>
        </span>
      </p>
      <div role="group" aria-label={`Ways after if (${fork.condition})`} className="mt-2 grid gap-1.5">
        {fork.ways.map((way) => (
          <button
            key={way.outcomeId}
            type="button"
            aria-pressed={way.chosen}
            onClick={() => (way.chosen ? undefined : onChoose(fork, way.outcomeId))}
            className={cn('flex items-baseline gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[13px]', way.chosen ? 'border-white/30 bg-surface text-ink' : 'border-line text-muted hover:border-white/25 hover:text-ink', focus)}
          >
            <span className="w-8 shrink-0 font-medium">{way.label}</span>
            <span className="min-w-0 flex-1">{way.next ? `→ ${way.next.title}` : '→ carries on'}</span>
            <span className="shrink-0 text-[11.5px]">{way.chosen ? 'Shown on the map' : 'Show this way'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function DeveloperFacts({ shown, base }: { shown: Shown; base: string }) {
  const step = shown as Partial<Step> & Shown;
  const rows: [string, string][] = [
    ['Stage', step.stage ? STAGES[step.stage].label : 'Gate'],
    ['How CodeDNA knows', CONFIDENCE_LABELS[step.confidence]],
    ...(step.depth !== undefined ? ([['Call depth', String(step.depth)]] as [string, string][]) : []),
    ['Lines', `${step.code.startLine}–${step.code.endLine} (highlight ${step.code.highlightLine}${step.code.highlightEndLine && step.code.highlightEndLine !== step.code.highlightLine ? `–${step.code.highlightEndLine}` : ''})`],
    ['Step id', step.id],
  ];
  return (
    <details className="group rounded-xl border border-line">
      <summary className={cn('flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium text-muted hover:text-ink', focus)}>
        <Icon name="terminal" className="h-3.5 w-3.5" />
        Developer details
        <Icon name="next" className="ml-auto h-3.5 w-3.5 transition-transform group-open:rotate-90" />
      </summary>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-line px-3 py-2.5 text-[12.5px]">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted">{name}</dt>
            <dd className="break-all font-mono text-ink">{value}</dd>
          </div>
        ))}
        {step.data?.in.length || step.data?.out.length ? (
          <div className="contents">
            <dt className="text-muted">Data</dt>
            <dd className="font-mono text-ink">{[...(step.data?.in ?? []).map((item) => `in ${item.name} (${item.from}, ${CONFIDENCE_LABELS[item.confidence].toLowerCase()})`), ...(step.data?.out ?? []).map((item) => `out ${item.name} (${item.from})`)].join(' · ')}</dd>
          </div>
        ) : null}
      </dl>
      <p className="border-t border-line px-3 py-2 text-[12.5px]">
        <NextLink href={`${base}/developer`} className={cn('text-muted underline-offset-4 hover:text-ink hover:underline', focus)}>
          The raw analysis for every flow →
        </NextLink>
      </p>
    </details>
  );
}

/** The inspector: what the picked stop or gate is, its steps, and the picked step's code. */
function Inspector({ item, index, count, shown, forks, feature, base, onPick, onChoose, onMove }: { item: TripItem; index: number; count: number; shown: Shown; forks: Fork[]; feature: Feature; base: string; onPick: (step: Shown) => void; onChoose: (fork: Fork, outcomeId: string) => void; onMove: ((delta: number) => void) | undefined }) {
  const steps = stepsOf(item);
  const stepFork = forks.find((fork) => fork.branch.stepId === shown.id);
  const otherForks = forks.filter((fork) => fork !== stepFork);
  const step = shown as Partial<Step> & Shown;
  const filePath = item.type === 'stop' && item.layer !== 'database' ? item.path.split('/').map(encodeURIComponent).join('/') : undefined;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
          {item.type === 'gate' ? (
            <>
              <Icon name={item.unknown ? 'unknown' : 'lock'} className="h-3.5 w-3.5" />
              {item.unknown ? 'Can’t see inside' : 'Permission check'}
            </>
          ) : (
            <>
              <Icon name={LAYER_ICON[item.layer]} className="h-3.5 w-3.5" />
              {LAYER_TEXT[item.layer].label}
            </>
          )}
          <span className="font-normal normal-case tracking-normal">{`· ${index + 1} of ${count}`}</span>
        </p>
        {onMove ? (
          <div className="flex gap-1">
            <ZoomButton label="Previous stop" onClick={() => onMove(-1)}>
              <Icon name="back" className="h-4 w-4" />
            </ZoomButton>
            <ZoomButton label="Next stop" onClick={() => onMove(1)}>
              <Icon name="next" className="h-4 w-4" />
            </ZoomButton>
          </div>
        ) : null}
      </div>
      <div>
        <h2 className="text-[22px] font-extrabold leading-tight text-ink">{itemName(item)}</h2>
        {item.type === 'stop' ? (
          <p className="mt-1 text-[13px] text-muted">
            {item.layer === 'database' ? `Through ${item.path}` : <span className="font-mono">{item.path}</span>}
            {filePath ? (
              <>
                {' · '}
                <NextLink href={`${base}/file/${filePath}`} className={cn('underline-offset-4 hover:text-ink hover:underline', focus)}>
                  {`About ${item.path.split('/').pop()} →`}
                </NextLink>
              </>
            ) : null}
          </p>
        ) : (
          <p className="mt-1 text-[13px] text-muted">{item.unknown ? 'Rules kept in the database (like row-level security) aren’t in the code CodeDNA reads.' : [item.where ? `Checked ${item.where}.` : undefined, item.exit].filter(Boolean).join(' ')}</p>
        )}
        <p className="mt-1 text-[12.5px] text-muted">{item.type === 'stop' ? LAYER_TEXT[item.layer].about : null}</p>
      </div>
      {item.type === 'stop' && item.state !== 'untested' ? (
        <p className={cn('flex items-center gap-2 text-[13px] font-medium', HEALTH[STOP_HEALTH[item.state]].text)}>
          <HealthLight health={STOP_HEALTH[item.state]} />
          {`Last test: ${HEALTH[STOP_HEALTH[item.state]].label.toLowerCase()}`}
        </p>
      ) : null}
      {item.type === 'stop' && item.failure ? <p className="rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] text-danger">{item.failure}</p> : null}
      {item.type === 'stop' && item.unknown ? (
        <p className="flex items-start gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-[13px] text-muted">
          <Icon name="unknown" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{`Unknown: CodeDNA couldn’t see ${item.unknown === 1 ? 'one part' : `${item.unknown} parts`} here, because it’s decided while the app runs.`}</span>
        </p>
      ) : null}

      {steps.length > 1 ? (
        <ol aria-label={`Steps in ${itemName(item)}`} className="space-y-0.5 rounded-xl border border-line p-1.5">
          {steps.map((entry) => {
            const forked = forks.some((fork) => fork.branch.stepId === entry.id);
            return (
              <li key={entry.id}>
                <button type="button" onClick={() => onPick(entry)} aria-pressed={entry.id === shown.id} className={cn('flex w-full items-baseline gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-2', entry.id === shown.id && 'bg-accent-soft', focus)}>
                  <span className="w-9 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted">{`:${entry.code.highlightLine}`}</span>
                  <span className="min-w-0 flex-1 text-ink">
                    <CodeText text={entry.plain || entry.title} />
                  </span>
                  {entry.confidence === 'gap' ? <Icon name="unknown" className="h-3.5 w-3.5 shrink-0 text-muted" title="Unknown" /> : null}
                  {forked ? <Icon name="branch" className="h-3.5 w-3.5 shrink-0 text-muted" title="The code decides which way here" /> : null}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}

      <section aria-label="The picked step" className="space-y-3">
        <div>
          {steps.length > 1 || shown.title !== itemName(item) ? <h3 className="text-[15px] font-semibold text-ink">{shown.title}</h3> : null}
          {shown.plain && shown.plain !== shown.title ? (
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
              <Glossed text={shown.plain} />
            </p>
          ) : null}
          <p className="mt-1 font-mono text-[12px] text-muted">{`${shown.code.path}:${shown.code.highlightLine}`}</p>
        </div>
        {step.data ? (
          <div className="space-y-2">
            <DataList title="Receives" items={step.data.in} />
            <DataList title="Passes on" items={step.data.out} />
          </div>
        ) : null}
        {stepFork ? <ForkChooser fork={stepFork} onChoose={onChoose} /> : null}
        <CodePanel code={shown.code} label={shown.code.path} />
        {shown.confidence === 'gap' ? (
          <p className="flex items-start gap-2 text-[13px] text-muted">
            <Icon name="unknown" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <Glossed text={shown.unknownReason ?? 'CodeDNA couldn’t see this part: it’s decided while the app runs.'} />
          </p>
        ) : null}
        {otherForks.map((fork) => {
          const at = feature.steps.find((entry) => entry.id === fork.branch.stepId);
          return at && item.type === 'stop' ? (
            <button key={fork.branch.id} type="button" onClick={() => onPick(at)} className={cn('flex w-full items-center gap-2 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-left text-[12.5px] text-muted hover:text-ink', focus)}>
              <Icon name="branch" className="h-3.5 w-3.5" />
              {`The code can go another way at :${at.code.highlightLine} (if ${fork.condition})`}
            </button>
          ) : item.type === 'gate' ? (
            <ForkChooser key={fork.branch.id} fork={fork} onChoose={onChoose} />
          ) : null;
        })}
        <DeveloperFacts shown={shown} base={base} />
      </section>
    </div>
  );
}

/**
 * The flow explorer: the trip as a map in three lanes, walked node by node. Arrows join only
 * steps that follow each other in the traced code; the data on an arrow is what the code (or the
 * last test) shows travelling there. Pan by dragging, zoom with the buttons or Ctrl + scroll, walk
 * with the arrow keys. The list view next to it says the same in order, for every reader.
 */
export function FlowExplorer({ feature, trip, choices, shown, base, onPick, onChoose, walkButtons = true, reached }: { feature: Feature; trip: FlowTrip; choices: Choices; shown: Shown; base: string; onPick: (step: Shown) => void; onChoose: (branchId: string, outcomeId: string, next?: string) => void; /** False where the page has its own step controls (Watch it). */ walkButtons?: boolean; /** For a test replay: how far along the trip the run has got; stops after it stay dim. */ reached?: number }) {
  const reduced = useReducedMotion();
  const [detail, setDetail] = useStored<Detail>('codedna:flow-detail', 'overview', ['overview', 'detail']);
  const map: FlowMap = useMemo(() => layoutFlow(trip, detail, feature.partial), [trip, detail, feature.partial]);
  const forks = useMemo(() => forksOf(feature, trip, choices), [feature, trip, choices]);
  const count = trip.items.length;
  const selected = Math.max(0, holderOf(trip.items, shown.id));
  const viewport = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [view, setView] = useState({ x: 24, y: 0, k: 1 });
  const [smooth, setSmooth] = useState(false);
  const [play, setPlay] = useState<{ edge: number; key: number }>();
  const placed = useRef(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | undefined>(undefined);
  const lastSelected = useRef(selected);
  /** The stop and map the camera last framed, so it moves only when either changes. */
  const framed = useRef<{ selected: number; map: FlowMap } | undefined>(undefined);
  const height = Math.min(620, Math.max(280, map.height + 40));

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // First view: life size, starting from the left, with the picked stop in sight.
  useEffect(() => {
    if (!box.width || placed.current) return;
    placed.current = true;
    const node = map.nodes[selected];
    // Life size where there is room; a little smaller on narrow screens so the next stop shows too.
    const k = Math.min(1, Math.max(0.75, box.width / 1100));
    const start = { x: 8, y: Math.max(8, (box.height - map.height * k) / 2), k };
    setView(node ? revealView(start, node, box, 0) : start);
    framed.current = { selected, map };
  }, [box, map, selected]);

  // Follow the walk: bring the picked stop into sight, and send the data along the arrow just crossed.
  useEffect(() => {
    if (!placed.current || !box.width) return;
    if (framed.current?.selected === selected && framed.current.map === map) return;
    framed.current = { selected, map };
    const node = map.nodes[selected];
    if (node) {
      setSmooth(!reduced);
      setView((current) => revealView(current, node, box));
    }
    if (lastSelected.current !== selected) {
      // Moving on along the trip sends the data along the arrow into the new stop.
      const edge = map.edges.find((item) => item.to === selected && selected > lastSelected.current);
      if (edge?.data && !reduced) setPlay((current) => ({ edge: edge.from, key: (current?.key ?? 0) + 1 }));
      lastSelected.current = selected;
    }
  }, [selected, map, box, reduced]);

  const zoomTo = useCallback(
    (k: number, at?: { x: number; y: number }) => {
      setView((current) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
        const point = at ?? { x: box.width / 2, y: box.height / 2 };
        return { k: next, x: point.x - ((point.x - current.x) * next) / current.k, y: point.y - ((point.y - current.y) * next) / current.k };
      });
    },
    [box],
  );
  const fit = useCallback(() => {
    setSmooth(!reduced);
    setView(fitView(map, box, MIN_ZOOM));
  }, [map, box, reduced]);
  const zoomBy = (factor: number) => {
    setSmooth(!reduced);
    zoomTo(view.k * factor);
  };

  // Ctrl/⌘ + scroll (and trackpad pinch) zooms where the pointer is; sideways scrolling pans. Plain scrolling still scrolls the page.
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
  }, []);

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, a')) return;
    drag.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSmooth(false);
  };
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const [dx, dy] = [event.clientX - start.x, event.clientY - start.y];
    if (Math.abs(dx) + Math.abs(dy) > 3) start.moved = true;
    setView((current) => ({ ...current, x: start.vx + dx, y: start.vy + dy }));
  };
  const pointerUp = () => {
    drag.current = undefined;
  };

  const pick = (index: number, moveFocus = false) => {
    const target = trip.items[Math.min(count - 1, Math.max(0, index))];
    if (!target) return;
    onPick(stepsOf(target)[0]!);
    if (moveFocus) requestAnimationFrame(() => buttons.current.get(trip.items.indexOf(target))?.focus({ preventScroll: true }));
  };
  const onNodeKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moves: Record<string, number> = { ArrowRight: selected + 1, ArrowDown: selected + 1, ArrowLeft: selected - 1, ArrowUp: selected - 1, Home: 0, End: count - 1 };
    const to = moves[event.key];
    if (to === undefined) return;
    event.preventDefault();
    pick(to, true);
  };
  const onViewportKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === '+' || event.key === '=') zoomBy(1.2);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / 1.2);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  };
  const choose = (fork: Fork, outcomeId: string) => onChoose(fork.branch.id, outcomeId, fork.ways.find((way) => way.outcomeId === outcomeId)?.next?.id);

  const item = trip.items[selected]!;
  const touching = new Set([selected - 1, selected]);
  const travelling = play && map.edges.find((edge) => edge.from === play.edge);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            label="How much to show"
            value={detail}
            onChange={setDetail}
            options={[
              { id: 'overview', label: 'Overview', hint: 'Each file and check, and the data that travels' },
              { id: 'detail', label: 'Details', hint: 'Also file paths, checks in the code, steps and unknown parts' },
            ]}
          />
          <div className="flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="Zoom">
            <ZoomButton label="Zoom out" onClick={() => zoomBy(1 / 1.2)}>
              −
            </ZoomButton>
            <span className="w-11 text-center font-mono text-[11.5px] tabular-nums text-muted" aria-live="off">{`${Math.round(view.k * 100)}%`}</span>
            <ZoomButton label="Zoom in" onClick={() => zoomBy(1.2)}>
              +
            </ZoomButton>
            <ZoomButton label="Fit the whole flow" onClick={fit}>
              Fit
            </ZoomButton>
          </div>
        </div>
        <div
          ref={viewport}
          role="group"
          aria-roledescription="flow map"
          aria-label={`Flow map: ${feature.title}`}
          aria-describedby="flow-map-help"
          onKeyDown={onViewportKey}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerUp}
          className="codedna-map-grid relative mt-3 cursor-grab touch-pan-y select-none overflow-hidden rounded-xl border border-line active:cursor-grabbing"
          style={{ height }}
        >
          <div className={cn('absolute left-0 top-0 origin-top-left', smooth && 'transition-transform duration-500 ease-[cubic-bezier(.22,.8,.3,1)]')} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: map.width, height: map.height }} onTransitionEnd={() => setSmooth(false)}>
            {map.lanes.map((lane) => (
              <div key={lane.layer} className={cn('absolute -left-[4000px] border-t border-dashed border-line', lane.layer === 'server' ? 'bg-white/[0.018]' : 'bg-transparent')} style={{ top: lane.top, height: lane.height, width: map.width + 8000 }} aria-hidden="true">
              </div>
            ))}
            <svg className="absolute left-0 top-0 overflow-visible" width={map.width} height={map.height} aria-hidden="true">
              <defs>
                <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="rgb(var(--line))" stroke="rgb(var(--color-code))" strokeWidth="1.5" />
                </marker>
              </defs>
              {map.edges.map((edge) => (
                <g key={edge.from}>
                  <path d={edge.d} fill="none" strokeWidth={touching.has(edge.from) ? 7 : 5.5} strokeLinecap="round" stroke="rgb(var(--line))" strokeDasharray={reached !== undefined && edge.to > reached ? '2 10' : undefined} opacity={reached !== undefined && edge.to > reached ? 0.3 : touching.has(edge.from) ? 1 : 0.55} className="transition-[opacity,stroke-width] duration-300" />
                  <path d={edge.d} fill="none" strokeWidth={1.25} stroke="rgb(var(--color-code))" strokeDasharray="1 9" strokeLinecap="round" markerEnd="url(#flow-arrow)" className="text-[rgb(var(--line))]" />
                </g>
              ))}
              {map.end ? <path d={map.end.d} fill="none" strokeWidth={4} strokeDasharray="2 10" strokeLinecap="round" stroke="rgb(var(--line))" opacity={0.6} /> : null}
            </svg>
            {map.edges.map((edge) => (
              <EdgeLabel key={edge.from} edge={edge} detail={detail} />
            ))}
            {map.nodes.map((node) => (
              <ForkStub key={`fork-${node.index}`} node={node} forks={forks.get(node.index) ?? []} onChoose={choose} onSelect={() => pick(node.index)} />
            ))}
            {map.nodes.map((node) => (
              <MapNodeView
                key={node.item.id}
                node={node}
                count={count}
                detail={detail}
                selected={node.index === selected}
                ahead={reached !== undefined && node.index > reached}
                forks={forks.get(node.index)}
                onSelect={() => pick(node.index)}
                onKey={onNodeKey}
                buttonRef={(element) => {
                  if (element) buttons.current.set(node.index, element);
                  else buttons.current.delete(node.index);
                }}
              />
            ))}
            {map.end ? (
              <div className="absolute flex items-center gap-2 rounded-xl border border-dashed border-white/25 px-3 text-[12px] text-muted" style={{ left: map.end.x, top: map.end.y, width: map.end.w, height: map.end.h }}>
                <Icon name="unknown" className="h-3.5 w-3.5 shrink-0" />
                CodeDNA stopped following here (a size or time limit)
              </div>
            ) : null}
            {travelling ? <Traveller edge={travelling} play={play.key} /> : null}
          </div>
          {/* Lane names stay at the left edge while the map moves under them. */}
          {map.lanes.map((lane) => (
            <span
              key={lane.layer}
              aria-hidden="true"
              className={cn('pointer-events-none absolute left-3 flex items-center gap-1.5 whitespace-nowrap rounded bg-code/85 px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-muted', smooth && 'transition-[top] duration-500 ease-[cubic-bezier(.22,.8,.3,1)]')}
              style={{ top: view.y + lane.top * view.k + 4 }}
            >
              <Icon name={LAYER_ICON[lane.layer]} className="h-3 w-3" />
              {LAYER_TEXT[lane.layer].label}
              <span className={cn("font-normal normal-case tracking-normal", (view.k < 0.7 || box.width < 640) && "hidden")}>{lane.empty ? '· nothing in this flow runs here' : `· ${LAYER_TEXT[lane.layer].about}`}</span>
            </span>
          ))}
        </div>
        <p id="flow-map-help" className="mt-2 text-[12px] text-muted">
          Arrows follow the order of the traced code. Drag to move · Ctrl + scroll or + / − to zoom · 0 fits the flow · ← → walk from stop to stop.
        </p>
        <p className="sr-only" aria-live="polite">{`${selected + 1} of ${count}: ${itemName(item)}`}</p>
      </div>
      <aside aria-label="Inspector" className="min-w-0 xl:sticky xl:top-6 xl:max-h-[calc(100vh-3rem)] xl:self-start xl:overflow-y-auto xl:pr-1">
        <Inspector item={item} index={selected} count={count} shown={shown} forks={forks.get(selected) ?? []} feature={feature} base={base} onPick={onPick} onChoose={choose} onMove={walkButtons ? (delta) => pick(selected + delta) : undefined} />
      </aside>
    </div>
  );
}
