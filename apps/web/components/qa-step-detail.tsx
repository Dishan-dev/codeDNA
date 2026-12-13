import type { QaStepResult } from '@codedna/shared';
import { cn } from '@/lib/utils';

export function QaStepDetail({ step, className }: { step: QaStepResult; className?: string }) {
  const message = step.reason ?? step.detail;
  const evidence = [...new Set([...(step.evidence ?? []), ...(step.http?.error ? [step.http.error] : [])])];
  if (!message && !step.fixHint && !evidence.length) return null;
  return (
    <div className={cn('mt-0.5 min-w-0 break-words text-[13px] leading-relaxed text-muted', className)}>
      {message ? <p>{message}</p> : null}
      {step.fixHint ? <p className="mt-0.5">{step.fixHint}</p> : null}
      {evidence.length ? (
        <details className="mt-1">
          <summary className="cursor-pointer font-medium text-accent">Details</summary>
          <pre className="mt-1 max-h-44 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-code p-2 font-mono text-[11.5px] text-ink">{evidence.join('\n')}</pre>
        </details>
      ) : null}
    </div>
  );
}
