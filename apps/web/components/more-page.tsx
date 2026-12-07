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
  { path: '/code', label: 'Code', icon: 'code', about: 'Every file the flows touch, line by line.' },
  { path: '/glossary', label: 'Glossary', icon: 'lightbulb', about: 'Developer words in plain English.' },
  { path: '/developer', label: 'Developer', icon: 'terminal', about: 'Raw data, limits and the bundle to download.' },
];

export function MorePage() {
  const { base } = useRepo();
  return (
    <>
      <PageHeader title="More">Lessons, testing details and the rest. Home and the flow trips cover what the app does and whether it works; these go deeper.</PageHeader>
      {/* Every page as a station on one line, like a route board. */}
      <ol className="relative mt-8 max-w-3xl">
        <span className="absolute bottom-6 left-[19px] top-6 w-[5px] rounded-full bg-accent" aria-hidden="true" />
        {MORE_PAGES.map((page) => (
          <li key={page.path}>
            <Link href={`${base}${page.path}`} className={cn('group relative flex items-center gap-4 rounded-lg py-3 pr-3', focus)}>
              <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border-[4px] border-accent bg-bg text-ink transition-colors group-hover:bg-accent group-hover:text-on-accent" aria-hidden="true">
                <Icon name={page.icon} className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1 border-b border-line pb-3">
                <span className="block text-[17px] font-extrabold text-ink group-hover:text-accent">{page.label}</span>
                <span className="block text-[13.5px] leading-relaxed text-muted">{page.about}</span>
              </span>
              <Icon name="next" className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
            </Link>
          </li>
        ))}
      </ol>
      <div className="mt-8 space-y-4">
        <AiWordingSwitch />
        <AiSettings />
      </div>
    </>
  );
}
