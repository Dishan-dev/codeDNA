import type { ReactNode } from 'react';
import { RichText } from '@codedna/learn-ui';
import { KIND_LABEL, type Finding, type Severity } from '@/lib/quality';
import { cn } from '@/lib/utils';

export const SEVERITY: Record<Severity, { label: string; chip: string; dot: string }> = {
  high: { label: 'High', chip: 'bg-danger-soft text-danger', dot: 'bg-danger' },
  medium: { label: 'Medium', chip: 'bg-warning-soft text-warning', dot: 'bg-warning' },
  low: { label: 'Low', chip: 'bg-surface-2 text-muted', dot: 'bg-muted' },
};

/**
 * One finding read from the code: how serious, what kind, what it means in plain words, and the
 * file and line it comes from. `children` holds the actions (see the flow, show the code…).
 */
export function FindingCard({ finding, context, children, headingLevel = 3 }: { finding: Finding; context?: string | undefined; children?: ReactNode; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <li className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('rounded-full px-2.5 py-0.5 text-[12px] font-semibold', SEVERITY[finding.severity].chip)}>
          {SEVERITY[finding.severity].label}
          <span className="sr-only"> risk</span>
        </span>
        <span className="text-[12.5px] font-medium text-muted">{KIND_LABEL[finding.kind]}</span>
      </div>
      <Heading className="mt-2 text-[16px] font-semibold leading-snug text-ink">{finding.title}</Heading>
      <p className="mt-1 text-[14px] leading-relaxed text-muted">
        <RichText text={finding.plain} />
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
        {finding.where ? <code className="font-mono text-[12px] text-muted">{finding.where}</code> : null}
        {context ? <span className="text-muted">{context}</span> : null}
        {children}
      </div>
    </li>
  );
}

/** The flows each finding belongs to, so a flow can show its own. */
export function findingsByFeature(findings: readonly Finding[]): Map<string, Finding[]> {
  const map = new Map<string, Finding[]>();
  for (const finding of findings) if (finding.featureId) map.set(finding.featureId, [...(map.get(finding.featureId) ?? []), finding]);
  return map;
}
