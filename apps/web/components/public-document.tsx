import Link from 'next/link';
import type { ReactNode } from 'react';
import { Brand, ButtonLink, focus } from './ui';
import { SiteFooter } from './site-footer';

export interface DocumentSection { id: string; title: string; content: ReactNode }

export function DocLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className={`rounded text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent ${focus}`}>{children}</a>;
}

export function PublicDocument({ title, eyebrow, description, sections, children }: { title: string; eyebrow: string; description: string; sections: DocumentSection[]; children?: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-bg/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Brand />
          <nav aria-label="Main" className="flex items-center gap-4 text-[13px] font-semibold sm:gap-6">
            <Link href="/docs" aria-current={title === 'Documentation' ? 'page' : undefined} className={`rounded text-muted hover:text-ink aria-[current=page]:text-accent ${focus}`}>Docs</Link>
            <Link href="/privacy" aria-current={title === 'Privacy policy' ? 'page' : undefined} className={`rounded text-muted hover:text-ink aria-[current=page]:text-accent ${focus}`}>Privacy</Link>
            <ButtonLink href="/#start" className="min-h-10 px-3 text-[13px]">Open CodeDNA</ButtonLink>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-7xl px-4 pb-20 pt-10 sm:px-6 sm:pt-16 lg:px-8">
        <div className="codedna-map-grid rounded-2xl border border-line bg-surface p-6 sm:p-10">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
          <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
          <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-muted">{description}</p>
          {children}
        </div>
        <div className="mt-10 grid items-start gap-10 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-16">
          <nav aria-label="On this page" className="rounded-xl border border-line bg-surface p-5 lg:sticky lg:top-6">
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-muted">On this page</p>
            <ol className="space-y-1">
              {sections.map((section, index) => <li key={section.id}><a href={`#${section.id}`} className={`flex gap-3 rounded-lg px-2 py-2 text-[13px] text-muted hover:bg-surface-2 hover:text-ink ${focus}`}><span aria-hidden="true" className="font-mono text-accent">{String(index + 1).padStart(2, '0')}</span>{section.title}</a></li>)}
            </ol>
          </nav>
          <div className="min-w-0 max-w-3xl space-y-12">
            {sections.map((section) => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className="scroll-mt-8 border-b border-line pb-10 last:border-0">
                <h2 id={`${section.id}-heading`} className="text-2xl font-bold tracking-tight">{section.title}</h2>
                <div className="mt-4 space-y-4 text-[15px] leading-7 text-muted [&_strong]:font-semibold [&_strong]:text-ink [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">{section.content}</div>
              </section>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
