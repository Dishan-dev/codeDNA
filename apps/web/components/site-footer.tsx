import Link from 'next/link';
import { Logo, focus } from './ui';

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-5 px-4 py-8 text-sm text-muted sm:px-6 lg:px-8">
        <span className="flex items-center gap-2.5"><Logo className="h-6 w-6" /> CodeDNA — learn from real code.</span>
        <nav aria-label="Resources" className="flex flex-wrap gap-x-6 gap-y-3">
          <Link href="/docs" className={`rounded hover:text-ink ${focus}`}>Documentation</Link>
          <Link href="/privacy" className={`rounded hover:text-ink ${focus}`}>Privacy policy</Link>
          <Link href="/docs#support" className={`rounded hover:text-ink ${focus}`}>Support</Link>
        </nav>
      </div>
    </footer>
  );
}
