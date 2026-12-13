import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeRepository, buildRepoBundle } from '@codedna/core';
import { describe, expect, it } from 'vitest';
import { readLocalSnapshot } from './local-snapshot.js';

/**
 * Golden repos: real public Next.js apps at pinned commits (golden-repos/repos.json). Each one's
 * analysis and learning plan is summed up and compared with a saved snapshot, so any change in
 * what CodeDNA finds on real code shows up in review. The repos are downloaded, not committed:
 * run `pnpm --filter @codedna/node golden:fetch` first; without them these tests are skipped.
 * After an intended change, update the snapshots with `vitest run -u`.
 */

interface GoldenRepo {
  name: string;
  repo: string;
  commit: string;
  folder?: string;
}

const base = join(import.meta.dirname, '..');
const { repos } = JSON.parse(readFileSync(join(base, 'golden-repos', 'repos.json'), 'utf8')) as { repos: GoldenRepo[] };
const folderOf = (repo: GoldenRepo) => join(base, '.golden-repos', `${repo.name}@${repo.commit.slice(0, 12)}`, ...(repo.folder ? repo.folder.split('/') : []));

/** What a reviewer should see change: no timings, no content hashes. */
async function summarise(repo: GoldenRepo) {
  const local = await readLocalSnapshot(folderOf(repo));
  // A clock that never moves: no time limit is hit, so the result is the same on any machine.
  const analysis = analyzeRepository(local.snapshot, { now: () => 0 });
  const { plan, learningPath } = buildRepoBundle(repo.name, analysis, 'github');
  return {
    repo: `${repo.repo}@${repo.commit.slice(0, 12)}${repo.folder ? `/${repo.folder}` : ''}`,
    framework: analysis.framework,
    supported: analysis.supported,
    partial: analysis.partial,
    stats: { files: analysis.stats.files, skippedFiles: analysis.stats.skippedFiles, imports: analysis.stats.imports, routes: analysis.stats.routes, features: analysis.stats.features },
    routes: analysis.routes.map((route) => `${route.kind} ${route.route}`).sort(),
    features: analysis.features.map((feature) => `${feature.id} → ${feature.title} [${feature.steps.length} steps]`),
    areas: (plan.areas ?? []).map((area) => `${area.title}: ${area.lessonIds.length} lessons, ${area.featureIds.length} features`),
    path: plan.path,
    learningPath,
  };
}

describe.each(repos)('golden repo $name', (repo) => {
  const there = existsSync(folderOf(repo));
  it.skipIf(!there)(`matches its snapshot (${repo.repo})`, async () => {
    await expect(JSON.stringify(await summarise(repo), null, 2)).toMatchFileSnapshot(join(base, 'golden-repos', 'snapshots', `${repo.name}.json`));
  }, 120_000);
});
