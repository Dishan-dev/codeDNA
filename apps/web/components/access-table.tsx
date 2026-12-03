'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { Icon } from '@codedna/learn-ui';
import { accessTable, type Cell } from '@/lib/access';
import { cn } from '@/lib/utils';
import { Glossed } from './glossary';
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
                <Link href={`${base}/flow/${bundle.slugs[warning.feature.id]}`} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-warning/40 bg-warning-soft/60 px-4 py-3 hover:border-warning/70', focus)}>
                  <span className="font-semibold text-warning">{`⚠ ${warning.text}`}</span>
                  <span className="text-[13px] text-muted">No sign-in check in front of it. The database may also check; CodeDNA can’t see that.</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!table.complete ? <p className="mt-6 text-[13.5px] text-muted">This project was read by an older CodeDNA, so only sign-in checks inside flows are shown. Open it again to read the middleware and layouts too.</p> : null}

      <Card className="mt-6 overflow-x-auto p-0 sm:p-0">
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
