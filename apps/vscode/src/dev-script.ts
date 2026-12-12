import { access, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

const LOCKFILES = { pnpm: ['pnpm-lock.yaml'], yarn: ['yarn.lock'], bun: ['bun.lock', 'bun.lockb'], npm: ['package-lock.json', 'npm-shrinkwrap.json'] };
type Manager = keyof typeof LOCKFILES;

interface Manifest {
  scripts?: Record<string, string>;
  packageManager?: string;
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
