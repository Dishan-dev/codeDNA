'use client';
import Link from 'next/link';
import { Icon, type IconName } from '@codedna/learn-ui';
import { cn } from '@/lib/utils';
import { AiSettings } from './ai-helper';
import { AiWordingSwitch } from './ai-wording';
import { useRepo } from './repo-shell';
import { PageHeader, focus } from './ui';

/** Everything beyond "what does it do, and does it work?", one tap away. */
export const MORE_PAGES: { path: string; label: string; icon: IconName; about: string }[] = [
  { path: '/learn', label: 'Learn', icon: 'book', about: 'Short lessons: watch a flow, then the ideas behind it.' },
  { path: '/qa', label: 'Testing', icon: 'play', about: 'Run the tester, see every case and user journey.' },
  { path: '/quality', label: 'Quality', icon: 'check', about: 'Risky places in the code and edge cases to try.' },
  { path: '/map', label: 'Map', icon: 'branch', about: 'Every part of the app and how its pages connect.' },
  { path: '/code', label: 'Code', icon: 'code', about: 'Every file the flows touch, line by line.' },
  { path: '/glossary', label: 'Glossary', icon: 'lightbulb', about: 'Developer words in plain English.' },
  { path: '/developer', label: 'Developer', icon: 'terminal', about: 'Raw data, limits and the bundle to download.' },
];

export function MorePage() {
  const { base } = useRepo();
  return (
    <>
      <PageHeader title="More">Lessons, testing details and the rest. Home and the flow trips cover what the app does and whether it works; these go deeper.</PageHeader>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {MORE_PAGES.map((page) => (
          <li key={page.path}>
            <Link href={`${base}${page.path}`} className={cn('codedna-sheen flex h-full flex-col rounded-2xl border border-line bg-surface p-5 shadow-card transition-all hover:-translate-y-0.5 hover:border-white/20 hover:shadow-lift', focus)}>
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface-2 text-ink" aria-hidden="true">
                <Icon name={page.icon} className="h-5 w-5" />
              </span>
              <span className="mt-3 text-[16px] font-semibold text-ink">{page.label}</span>
              <span className="mt-1 text-[13.5px] leading-relaxed text-muted">{page.about}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-8 space-y-4">
        <AiWordingSwitch />
        <AiSettings />
      </div>
    </>
  );
}
