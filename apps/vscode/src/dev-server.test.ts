import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CancellationToken, Uri } from 'vscode';
import { answers } from './api.js';
import { startDevServer } from './dev-server.js';

const tasks = vi.hoisted(() => ({ executeTask: vi.fn(), onDidEndTask: vi.fn() }));

vi.mock('./api.js', () => ({ answers: vi.fn() }));
vi.mock('vscode', () => ({
  workspace: { getWorkspaceFolder: () => ({ name: 'sample app' }) },
  tasks,
  Task: class {
    constructor(readonly definition: unknown, readonly scope: unknown, readonly name: string, readonly source: string, readonly execution: unknown) {}
  },
  ShellExecution: class {
    constructor(readonly command: string, readonly args: string[], readonly options: unknown) {}
  },
}));

const folder = { fsPath: 'sample app' } as Uri;
const url = 'http://localhost:5173';
const script = { manager: 'pnpm', name: 'dev', defaultPort: 5173 } as const;

describe('starting the local dev server', () => {
  beforeEach(() => {
    vi.mocked(answers).mockReset();
    tasks.executeTask.mockReset();
    tasks.onDidEndTask.mockReset().mockReturnValue({ dispose: vi.fn() });
  });

  it('reuses an app that is already running without owning a task', async () => {
    vi.mocked(answers).mockResolvedValue(true);
    await expect(startDevServer(folder, url, script, { isCancellationRequested: false } as CancellationToken, vi.fn())).resolves.toBeUndefined();
    expect(tasks.executeTask).not.toHaveBeenCalled();
  });

  it('waits for the app and returns the owned task when it is ready', async () => {
    const task = { terminate: vi.fn() };
    vi.mocked(answers).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    tasks.executeTask.mockResolvedValue(task);
    await expect(startDevServer(folder, url, script, { isCancellationRequested: false } as CancellationToken, vi.fn())).resolves.toBe(task);
    expect(tasks.executeTask).toHaveBeenCalledWith(expect.objectContaining({ execution: expect.objectContaining({ command: 'pnpm', args: ['run', 'dev'], options: expect.objectContaining({ cwd: folder.fsPath, env: { PORT: '5173' } }) }) }));
    expect(task.terminate).not.toHaveBeenCalled();
  });

  it('stops the owned task when startup is cancelled', async () => {
    const token = { isCancellationRequested: false };
    const task = { terminate: vi.fn() };
    vi.mocked(answers).mockResolvedValue(false);
    tasks.executeTask.mockImplementation(async () => {
      token.isCancellationRequested = true;
      return task;
    });
    await expect(startDevServer(folder, url, script, token as CancellationToken, vi.fn())).resolves.toBeUndefined();
    expect(task.terminate).toHaveBeenCalledOnce();
  });
});
