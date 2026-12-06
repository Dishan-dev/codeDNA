'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Icon } from '@codedna/learn-ui';
import { accessTable, type Cell } from '@/lib/access';
import { buildNetwork, reach, type NetLine, type Person } from '@/lib/network';
import { cn } from '@/lib/utils';
import { Glossed } from './glossary';
import { StationInfo } from './network-panel';
import { LineBadge, TransitMap, type Lens } from './transit-map';
import { useRepo } from './repo-shell';
import { Card, PageHeader, focus } from './ui';

const CELL: Record<Cell, { text: string; label: string; className: string }> = {
  yes: { text: '✓', label: 'can', className: 'text-success' },
  own: { text: 'Own only', label: 'can, for their own', className: 'text-ink' },
  no: { text: '🔒', label: 'can’t', className: 'text-muted' },
};

/** "Is anything unprotected?" Who can reach each flow, and plain warnings where nothing checks. */
export function AccessPage() {
  const { bundle, base } = useRepo();
  const table = useMemo(() => accessTable(bundle.features), [bundle.features]);
  const network = useMemo(() => buildNetwork(bundle), [bundle]);
  const people = useMemo<{ label: string; person: Person; column: number }[]>(
    () => table.columns.map((column, index) => ({ label: column, column: index, person: index === 0 ? { kind: 'visitor' } : index === 1 ? { kind: 'signed-in' } : { kind: 'role', role: column } })),
    [table.columns],
  );
  const [who, setWho] = useState(0);
  const [station, setStation] = useState<string>();
  const looking = people[who] ?? people[0]!;
  // How far this person gets on each line: stopped at a check on the way, or before the flow
  // starts by a check around it (middleware, layout) that the access table knows.
  const blocked = useMemo(() => {
    const map = new Map<string, number | 'start'>();
    for (const line of network.lines) {
      const at = reach(line, looking.person);
      const row = table.rows.find((item) => item.feature.id === line.feature.id);
      if (at !== undefined) map.set(line.feature.id, at);
      else if (row?.cells[looking.column] === 'no') map.set(line.feature.id, 'start');
    }
    return map;
  }, [network, looking, table.rows]);
  const lens: Lens = useMemo(() => ({ kind: 'access', blocked, who: looking.label === 'Visitor' ? 'A visitor' : looking.label === 'Signed in' ? 'Someone signed in' : `Someone with the ${looking.label.toLowerCase()} role` }), [blocked, looking.label]);
  const stoppedBy = (line: NetLine) => {
    const at = blocked.get(line.feature.id);
    if (at === undefined) return undefined;
    if (at === 'start') return 'a check before the page opens';
    const gate = line.trip.items[at];
    return gate?.type === 'gate' ? `“${gate.label}” in ${gate.step.code.path}:${gate.step.code.highlightLine}` : 'a check';
  };
  const open = network.lines.filter((line) => !blocked.has(line.feature.id));
  const selected = station ? network.stations.find((item) => item.id === station) : undefined;
  return (
    <>
      <PageHeader title="Who can do what"><Glossed text="Each flow, and who can use it: a visitor, anyone signed in, or a role the code checks for. Read from the middleware, the layouts and the flows themselves." /></PageHeader>

      {table.warnings.length ? (
        <section aria-labelledby="warnings-heading" className="mt-8">
          <h2 id="warnings-heading" className="sr-only">
            Warnings
          </h2>
          <ul className="space-y-2">
            {table.warnings.map((warning) => (
              <li key={warning.feature.id}>
                <Link href={`${base}/flow/${bundle.slugs[warning.feature.id]}`} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-warning/50 bg-warning-soft/60 px-4 py-3 hover:border-warning', focus)}>
                  <span className="font-semibold text-warning">{`⚠ ${warning.text}`}</span>
                  <span className="text-[13px] text-muted">No sign-in check in front of it. The database may also check; CodeDNA can’t see that.</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!table.complete ? <p className="mt-6 text-[13.5px] text-muted">This project was read by an older CodeDNA, so only sign-in checks inside flows are shown. Open it again to read the middleware and layouts too.</p> : null}

      <section aria-labelledby="lens-heading" className="mt-8">
        <h2 id="lens-heading" className="text-[22px] font-extrabold tracking-tight text-ink">
          How far each person gets
        </h2>
        <p className="mt-1 max-w-3xl text-[14px] text-muted">Pick who is using the app. Each line is drawn as far as the code lets them go; after the check that turns them away it fades. Checks CodeDNA can’t see, like rules inside the database, never count as stopping anyone.</p>
        <div className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <TransitMap
              network={network}
              label={`Who can reach what: ${looking.label}`}
              lens={lens}
              selected={station}
              onSelect={(id) => setStation(id === station ? undefined : id)}
              height={Math.min(720, Math.max(360, network.height * 0.7 + 56))}
              toolbar={
                <div role="group" aria-label="Who is using the app" className="inline-flex flex-wrap rounded-lg border border-line bg-surface p-0.5">
                  {people.map((item, index) => (
                    <button key={item.label} type="button" aria-pressed={who === index} onClick={() => setWho(index)} className={cn('rounded-md px-3 py-1.5 text-[13px] font-bold', who === index ? 'bg-accent text-on-accent' : 'text-muted hover:text-ink', focus)}>
                      {item.label}
                    </button>
                  ))}
                </div>
              }
            />
          </div>
          <aside aria-label="What they can do" className="min-w-0 rounded-xl border border-line bg-surface p-4 xl:self-start">
            {selected ? (
              <StationInfo network={network} station={selected} lineExtra={(line) => (blocked.has(line.feature.id) ? <Icon name="lock" className="h-3.5 w-3.5 text-warning" /> : null)} />
            ) : (
              <div className="space-y-3">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">{looking.label}</p>
                <h3 className="text-[20px] font-extrabold leading-tight text-ink">{`Can do ${open.length} of ${network.lines.length}`}</h3>
                <ul className="space-y-2">
                  {network.lines.map((line) => {
                    const by = stoppedBy(line);
                    return (
                      <li key={line.feature.id} className="flex items-start gap-2.5 text-[13.5px]">
                        <LineBadge line={line} className="mt-0.5" />
                        <span className="min-w-0">
                          <Link href={`${base}/flow/${bundle.slugs[line.feature.id]}`} className={cn('font-bold text-ink hover:underline', focus)}>
                            {line.feature.title}
                          </Link>
                          <span className={cn('block text-[12.5px]', by ? 'text-warning' : 'text-muted')}>{by ? (by.startsWith('“') ? `Stopped at ${by}` : `Stopped by ${by}`) : 'Nothing in the code stops them'}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </aside>
        </div>
      </section>

      <h2 className="mt-10 text-[18px] font-extrabold tracking-tight text-ink">The same, as a table</h2>
      <Card className="mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="w-full min-w-[520px] text-left text-[14px]">
          <caption className="sr-only">Who can use each flow</caption>
          <thead>
            <tr className="border-b border-line text-[12px] uppercase tracking-[0.08em] text-muted">
              <th scope="col" className="px-4 py-3 font-semibold">
                Flow
              </th>
              {table.columns.map((column) => (
                <th key={column} scope="col" className="px-4 py-3 text-center font-semibold">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.feature.id} className="border-b border-line/60 last:border-0">
                <th scope="row" className="px-4 py-3 font-normal">
                  <Link href={`${base}/flow/${bundle.slugs[row.feature.id]}`} className={cn('font-medium text-ink hover:underline', focus)}>
                    {row.feature.title}
                  </Link>
                  {row.saves ? (
                    <span className="mt-0.5 flex items-center gap-1 text-[12px] text-muted">
                      <Icon name="database" className="h-3 w-3" /> may also be checked by the database
                    </span>
                  ) : null}
                </th>
                {row.cells.map((cell, index) => (
                  <td key={table.columns[index]} className={cn('px-4 py-3 text-center', CELL[cell].className)}>
                    <span aria-hidden="true">{CELL[cell].text}</span>
                    <span className="sr-only">{`${table.columns[index]} ${CELL[cell].label}`}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
