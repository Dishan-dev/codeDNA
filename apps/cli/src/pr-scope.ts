import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { RepoAnalysis } from '@codedna/shared';

const runGit = promisify(execFile);

export async function changedFiles(root: string, base: string): Promise<string[]> {
  const git = async (args: string[]) => (await runGit('git', args, { cwd: root, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 })).stdout;
  try {
    const commit = (await git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`])).trim();
    const ancestor = (await git(['merge-base', commit, 'HEAD'])).trim();
    const [tracked, untracked] = await Promise.all([
      git(['diff', '--relative', '--name-only', '--no-renames', '-z', ancestor, '--', '.']),
      git(['ls-files', '--others', '--exclude-standard', '-z', '--', '.']),
    ]);
    return [...new Set(`${tracked}${untracked}`.split('\0').filter((path) => path && !path.startsWith('.codedna/')))].sort();
  } catch {
    throw new Error(`CodeDNA couldn’t compare this checkout with “${base}”. Fetch the base branch and its history, then try again.`);
  }
}

/** Walk reverse imports so changes to shared code include their callers. */
export function affectedFeatures(analysis: RepoAnalysis, changed: readonly string[]): string[] {
  const browserFlows = analysis.features.filter((feature) => feature.entryKind !== 'route-handler' && feature.entryKind !== 'server-action');
  if (changed.some((file) => /(?:^|\/)(?:(?:next|vite)\.config\.[^/]+|(?:middleware|proxy)\.[cm]?[jt]s|(?:ts|js)config\.json|package\.json|(?:pnpm-lock|package-lock|yarn\.lock|bun\.lock)(?:\.yaml|\.json|b)?|codedna\.config\.json)$/.test(file))) {
    return browserFlows.map((feature) => feature.id);
  }
  const callers = new Map<string, string[]>();
  for (const edge of analysis.imports) {
    if (!edge.target || edge.kind === 'type') continue;
    const files = callers.get(edge.target) ?? [];
    files.push(edge.from);
    callers.set(edge.target, files);
  }
  const affected = new Set(changed);
  for (const path of affected) for (const caller of callers.get(path) ?? []) affected.add(caller);
  const pages = new Set(analysis.routes.filter((route) => route.kind === 'page' && [route.file, ...(route.layouts ?? [])].some((path) => affected.has(path))).map((route) => route.route));
  return browserFlows.filter((feature) => (feature.page && pages.has(feature.page)) || [feature.entry, ...feature.steps.map((step) => step.code), ...(feature.gates ?? []).map((gate) => gate.code), ...(feature.rules ?? []).map((rule) => rule.code)].some((ref) => affected.has(ref.path)))
    .map((feature) => feature.id);
}
