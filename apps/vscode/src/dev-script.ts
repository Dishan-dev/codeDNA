import { access, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

const LOCKFILES = { pnpm: ['pnpm-lock.yaml'], yarn: ['yarn.lock'], bun: ['bun.lock', 'bun.lockb'], npm: ['package-lock.json', 'npm-shrinkwrap.json'] };
type Manager = keyof typeof LOCKFILES;

interface Manifest {
  scripts?: Record<string, string>;
  packageManager?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface DevScript {
  manager: Manager;
  name: 'dev' | 'start';
  defaultPort: number;
}

async function manifestAt(folder: string): Promise<Manifest | undefined> {
  try {
    return (JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) ?? undefined) as Manifest | undefined;
  } catch {
    return undefined;
  }
}

function within(root: string, folder: string): boolean {
  const path = relative(root, folder);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function isAppFolder(folder: string): Promise<boolean> {
  const manifest = await manifestAt(folder);
  if (!manifest?.dependencies?.next && !manifest?.devDependencies?.next) return false;
  return (await Promise.all(['app', 'src/app'].map((path) => access(join(folder, path)).then(() => true, () => false)))).some(Boolean);
}

/** Prefer the app containing the open file. A standalone app or a single nested app needs no setting. */
export async function pickAppFolder(workspace: string, activeFile: string | undefined, candidates: readonly string[]): Promise<string | undefined> {
  if (activeFile && within(workspace, activeFile)) {
    for (let folder = dirname(activeFile); within(workspace, folder); folder = dirname(folder)) {
      if (await isAppFolder(folder)) return folder;
      if (folder === workspace || dirname(folder) === folder) break;
    }
  }
  if (await isAppFolder(workspace)) return workspace;
  const folders = [...new Set(candidates)].filter((folder) => within(workspace, folder) && folder !== workspace);
  const apps = (await Promise.all(folders.map(async (folder) => await isAppFolder(folder) ? folder : undefined))).filter((folder): folder is string => folder !== undefined);
  return apps.length === 1 ? apps[0] : apps.find((folder) => relative(workspace, folder) === join('apps', 'web'));
}

export async function findDevScript(folder: string, workspace: string): Promise<DevScript | undefined> {
  const manifest = await manifestAt(folder);
  const name = (['dev', 'start'] as const).find((script) => typeof manifest?.scripts?.[script] === 'string' && manifest.scripts[script].trim());
  if (!manifest || !name) return undefined;
  const script = manifest.scripts![name]!;
  const defaultPort = /\bvite\b/.test(script) ? 5173 : /\bastro\b/.test(script) ? 4321 : 3000;
  const managers = Object.keys(LOCKFILES) as Manager[];

  for (let current = folder; ; current = dirname(current)) {
    const config = current === folder ? manifest : await manifestAt(current);
    const declared = typeof config?.packageManager === 'string' ? config.packageManager.split('@')[0] : undefined;
    if (managers.includes(declared as Manager)) return { manager: declared as Manager, name, defaultPort };
    for (const manager of managers) {
      for (const lockfile of LOCKFILES[manager]) {
        if (await access(join(current, lockfile)).then(() => true, () => false)) return { manager, name, defaultPort };
      }
    }
    if (current === workspace || dirname(current) === current) break;
    const parent = relative(workspace, dirname(current));
    if (parent === '..' || parent.startsWith(`..${sep}`) || isAbsolute(parent)) break;
  }

  return { manager: 'npm', name, defaultPort };
}
