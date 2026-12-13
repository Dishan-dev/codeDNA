'use client';
import type { FlowState } from '@/lib/qa-flows';
import { cn } from '@/lib/utils';

/** A flow's health in one word, with its light. Colour always comes with the word. */
export type Health = 'works' | 'broken' | 'flaky' | 'look' | 'untested' | 'testing';
export const HEALTH: Record<Health, { label: string; light: string; text: string }> = {
  broken: { label: 'Broken', light: 'bg-danger shadow-[0_0_8px_1px_rgb(var(--color-danger)/0.7)]', text: 'text-danger' },
  flaky: { label: 'Flaky', light: 'bg-warning', text: 'text-warning' },
  look: { label: 'To look at', light: 'bg-warning shadow-[0_0_8px_1px_rgb(var(--color-warning)/0.6)]', text: 'text-warning' },
  works: { label: 'Works', light: 'codedna-signal', text: 'text-success' },
  testing: { label: 'Testing…', light: 'bg-accent animate-pulse', text: 'text-ink' },
  untested: { label: 'Not tested', light: 'bg-line', text: 'text-muted' },
};
export function healthOf(state: FlowState | undefined): Health {
  if (state === 'failed') return 'broken';
  if (state === 'flaky') return 'flaky';
  if (state === 'warning') return 'look';
  if (state === 'passed') return 'works';
  if (state === 'running') return 'testing';
  return 'untested';
}
export function HealthLight({ health, className }: { health: Health; className?: string }) {
  return <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', HEALTH[health].light, className)} aria-hidden="true" />;
}
