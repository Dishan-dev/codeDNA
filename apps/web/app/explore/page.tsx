import { ExploreLibrary } from '@/components/explore-library';
import { StarterList } from '@/components/start-page';
import { Brand } from '@/components/ui';
import { SiteFooter } from '@/components/site-footer';

export const metadata = { title: 'Explore' };

export default function ExplorePage() {
  return (
    <>
      <header className="mx-auto flex max-w-6xl items-center px-4 py-3 sm:px-6">
        <Brand />
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Explore</h1>
        <p className="mt-2 max-w-2xl text-muted">Learn from real apps. Starter repos open instantly; library apps are real open-source projects, read from GitHub at their latest commit.</p>

        <section aria-labelledby="starters" className="mt-10">
          <h2 id="starters" className="text-xl font-semibold tracking-tight text-ink">
            Starter repos
          </h2>
          <p className="mb-5 mt-1 max-w-2xl text-[14px] text-muted">Small apps with lessons ready to go. Pick one to see how CodeDNA turns code into stories and challenges.</p>
          <StarterList />
        </section>

        <section aria-labelledby="library" className="mt-14">
          <h2 id="library" className="text-xl font-semibold tracking-tight text-ink">
            Library
          </h2>
          <p className="mb-5 mt-1 max-w-2xl text-[14px] text-muted">Real open-source Next.js apps, easiest first, each with the ideas to look for in order. Opening one downloads and reads its code (never runs it), so the lessons match the real project. Big apps take a minute.</p>
          <p className="mb-5 text-[13px] text-muted">Hosted imports cache public source code on our server. <a href="/privacy#repository-data" className="rounded text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">How your code is handled</a></p>
          <ExploreLibrary />
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
