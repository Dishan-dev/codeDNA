import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findDevScript } from './dev-script.js';

vi.mock('node:fs/promises', () => ({ access: vi.fn(), readFile: vi.fn() }));

const workspace = resolve('sample-workspace');
const app = join(workspace, 'apps', 'web');

describe('finding the app startup script', () => {
  beforeEach(() => {
    vi.mocked(readFile).mockReset().mockRejectedValue(new Error('No package.json'));
    vi.mocked(access).mockReset().mockRejectedValue(new Error('No lockfile'));
  });

  it('starts the nested app with the workspace package manager', async () => {
    vi.mocked(readFile).mockImplementation(async (path) => {
      if (path === join(app, 'package.json')) return JSON.stringify({ scripts: { dev: 'vite', start: 'vite preview' } });
      if (path === join(workspace, 'package.json')) return JSON.stringify({ packageManager: 'pnpm@9.15.9' });
      throw new Error('No package.json');
    });
    await expect(findDevScript(app, workspace)).resolves.toEqual({ manager: 'pnpm', name: 'dev', defaultPort: 5173 });
  });

  it('uses a local lockfile and falls back to the start script', async () => {
    vi.mocked(readFile).mockResolvedValue(JSON.stringify({ scripts: { start: 'next start' } }));
    vi.mocked(access).mockImplementation(async (path) => {
      if (path !== join(app, 'yarn.lock')) throw new Error('No lockfile');
    });
    await expect(findDevScript(app, workspace)).resolves.toEqual({ manager: 'yarn', name: 'start', defaultPort: 3000 });
  });

  it('requires a script in the selected app even when the workspace has one', async () => {
    vi.mocked(readFile).mockImplementation(async (path) => JSON.stringify({ scripts: path === join(app, 'package.json') ? { build: 'next build' } : { dev: 'turbo dev' } }));
    await expect(findDevScript(app, workspace)).resolves.toBeUndefined();
  });
});
