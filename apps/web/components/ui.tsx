import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from '@codedna/learn-ui';
import { cn } from '@/lib/utils';

export const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent bg-[radial-gradient(circle_at_30%_25%,rgb(255_255_255/0.55),transparent_55%)] text-on-accent shadow-[inset_0_-2px_4px_rgb(0_0_0/0.18),0_0_18px_-4px_rgb(var(--color-accent)/0.7)]', className)} aria-hidden="true">
      {/* Two lines meeting at an interchange: the transit-map mark. */}
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 17h5l6-10h5" />
        <path d="M4 7h4" opacity=".55" />
        <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

/**
 * The loader: the logo, alive. Its line draws itself while a train rides it, a halo turns around
 * the disc and a glow breathes under it. The message is announced to screen readers; with reduced
 * motion it is the still logo.
 */
export function LogoLoader({ message, size = 88, className }: { message?: ReactNode; size?: number; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col items-center gap-5 text-center', className)}>
      <span className="codedna-loader" style={{ '--size': `${size}px` } as CSSProperties} aria-hidden="true">
        <span className="codedna-loader-glow" />
        <span className="codedna-loader-track" />
        <span className="codedna-loader-halo" />
        <span className="relative grid place-items-center rounded-full bg-accent bg-[radial-gradient(circle_at_30%_25%,rgb(255_255_255/0.6),transparent_55%)] text-on-accent shadow-[inset_0_-3px_6px_rgb(0_0_0/0.2)]" style={{ width: size * 0.64, height: size * 0.64 }}>
          <svg viewBox="0 0 24 24" style={{ width: size * 0.4, height: size * 0.4 }} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className="overflow-visible">
            <path d="M4 7h4" opacity=".35" />
            <path d="M4 17h5l6-10h5" opacity=".25" />
            <path className="codedna-loader-path" d="M4 17h5l6-10h5" />
            <circle className="codedna-loader-dot" cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
            <circle className="codedna-loader-train" r="1.9" fill="rgb(var(--color-bg))" stroke="none" />
          </svg>
        </span>
      </span>
      {message ? <p className="text-[14.5px] font-semibold text-ink/85">{message}</p> : <span className="sr-only">Loading…</span>}
    </div>
  );
}

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className={cn('inline-flex min-h-[44px] items-center gap-2.5 rounded-lg text-[15px] font-semibold tracking-tight text-ink', focus)} aria-label="CodeDNA home">
      <Logo />
      <span className={compact ? 'hidden sm:inline' : ''}>CodeDNA</span>
    </Link>
  );
}

/** The look of a button, for a real <button> that should match ButtonLink. */
export function buttonClass(variant: 'primary' | 'secondary' | 'quiet' = 'primary', size: 'md' | 'lg' = 'md'): string {
  return cn(
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-[15px] font-semibold transition-all',
    size === 'lg' ? 'h-12 px-6' : 'px-4',
    variant === 'primary' && 'bg-accent text-on-accent hover:brightness-110',
    variant === 'secondary' && 'glass-pane border border-line text-ink hover:border-accent/60',
    variant === 'quiet' && 'px-2 text-accent hover:underline',
    focus,
  );
}

export function ButtonLink({
  href,
  children,
  variant = 'primary',
  icon,
  size = 'md',
  className,
}: {
  href: string;
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'quiet';
  icon?: IconName;
  size?: 'md' | 'lg';
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(buttonClass(variant, size), className)}
    >
      {icon ? <Icon name={icon} className="h-4 w-4" /> : null}
      {children}
    </Link>
  );
}

export function Card({ children, className, as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'article' | 'li' }) {
  return <Tag className={cn('glass rounded-xl border border-line p-5 sm:p-6', className)}>{children}</Tag>;
}

export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2.5 text-[13px] font-medium text-ink', className)}>{children}</span>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs font-semibold uppercase tracking-[0.12em] text-muted', className)}>{children}</p>;
}

/** A ring that fills with progress; the number is always written inside. */
export function ProgressRing({ value, total, label, size = 64 }: { value: number; total: number; label: string; size?: number }) {
  const ratio = total ? value / total : 0;
  const circumference = 2 * Math.PI * 26;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${value} of ${total}`}>
      <svg viewBox="0 0 64 64" className="-rotate-90" style={{ width: size, height: size }} aria-hidden="true">
        <circle cx="32" cy="32" r="26" fill="none" strokeWidth="6" className="stroke-line" />
        <circle cx="32" cy="32" r="26" fill="none" strokeWidth="6" strokeLinecap="round" className="stroke-accent transition-[stroke-dashoffset] duration-700" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-sm font-semibold tabular-nums text-ink" aria-hidden="true">
        {value}/{total}
      </span>
    </div>
  );
}

/** Difficulty as dots with a written label. */
export function Difficulty({ level }: { level: 1 | 2 | 3 }) {
  const label = ['Easy', 'Medium', 'Harder'][level - 1];
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
      <span className="flex gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((dot) => (
          <span key={dot} className={cn('h-1.5 w-1.5 rounded-full', dot <= level ? 'bg-accent' : 'bg-line')} />
        ))}
      </span>
      {label}
    </span>
  );
}

export function PageMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {children ? <div className="mt-3 text-muted">{children}</div> : null}
    </div>
  );
}

/** Page title block used across repo screens. */
export function PageHeader({ eyebrow, title, children, actions }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-2">{eyebrow}</div> : null}
        <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-[36px]">{title}</h1>
        {children ? <div className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">{children}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  id: T;
  label: ReactNode;
  /** Shown as a badge after the label, never typed into it. */
  count?: number | string;
  /** A colour dot before the label (a Tailwind bg class). */
  dot?: string;
  /** A second, smaller line under the label. */
  note?: string;
  hint?: string;
}

/**
 * The one segmented control: a row of options in a track, the picked one in signal yellow.
 * Counts sit in their own badge and dots in their own slot, so every option lines up the same.
 * As `tabs` it is a tablist that drives `controls`; otherwise a group of pressed buttons.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  tabs,
  controls,
  className,
}: {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  tabs?: boolean;
  controls?: string;
  className?: string;
}) {
  return (
    <div role={tabs ? 'tablist' : 'group'} aria-label={label} className={cn('glass-pane inline-flex max-w-full flex-wrap items-stretch gap-0.5 rounded-lg border border-line p-1', className)}>
      {options.map((option) => {
        const on = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            {...(tabs ? { role: 'tab', 'aria-selected': on, ...(controls ? { 'aria-controls': controls } : {}) } : { 'aria-pressed': on })}
            title={option.hint}
            onClick={() => onChange(option.id)}
            className={cn(
              'inline-flex min-h-8 items-center gap-2 whitespace-nowrap rounded-md px-3 text-left text-[13px] font-bold leading-none transition-colors',
              option.note && 'py-1.5',
              on ? 'bg-accent text-on-accent' : 'text-muted hover:bg-surface-2 hover:text-ink',
              focus,
            )}
          >
            {option.dot ? <span className={cn('h-2 w-2 shrink-0 rounded-full', option.dot, on && 'ring-2 ring-on-accent/30')} aria-hidden="true" /> : null}
            <span className={option.note ? 'flex flex-col gap-1' : undefined}>
              <span>{option.label}</span>
              {option.note ? <span className={cn('text-[11.5px] font-medium', on ? 'text-on-accent/75' : 'text-muted')}>{option.note}</span> : null}
            </span>
            {option.count !== undefined ? (
              <>
                <span className={cn('rounded px-1.5 py-[3px] text-[11px] font-extrabold tabular-nums leading-none', on ? 'bg-on-accent/15 text-on-accent' : 'bg-surface-2 text-ink/80')} aria-hidden="true">
                  {option.count}
                </span>
                <span className="sr-only">{`: ${option.count}`}</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
