import type { Metadata } from 'next';
import { DeployedUiCheck } from '@/components/deployed-ui-check';
import { SiteFooter } from '@/components/site-footer';
import { Brand } from '@/components/ui';

export const metadata: Metadata = { title: 'Test a deployed site' };

export default function TestingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line bg-bg/90">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8"><Brand /></div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 sm:py-16">
        <h1 className="mb-6 text-3xl font-extrabold tracking-tight sm:text-4xl">Test a deployed site</h1>
        <DeployedUiCheck />
      </main>
      <SiteFooter />
    </div>
  );
}
