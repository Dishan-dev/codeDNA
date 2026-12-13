import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { announcedAppUrl, ensureApp, type AppServer } from './start-app.js';

describe('starting the app for a look-only check', () => {
  it('reads the app port from Next.js or Vite startup messages', () => {
    expect(announcedAppUrl('Next.js 15\n - Local: http://localhost:4173\n ✓ Ready')).toBe('http://localhost:4173');
    expect(announcedAppUrl('\u001b[32m  ➜ Local:   http://127.0.0.1:5174/\u001b[0m')).toBe('http://127.0.0.1:5174');
    expect(announcedAppUrl('Listening on http://0.0.0.0:4999')).toBe('http://127.0.0.1:4999');
    expect(announcedAppUrl('Local: http://localhost:999999')).toBeUndefined();
    expect(announcedAppUrl('Local: http://localhost.evil.com:4000')).toBeUndefined();
  });

  it('starts a project, tracks its actual port, and only stops the process it owns', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'codedna-dev-app-'));
    const controller = new AbortController();
    let app: AppServer | undefined;
    try {
      await writeFile(join(folder, 'package.json'), JSON.stringify({ scripts: { dev: 'node app.cjs' } }));
      await writeFile(join(folder, 'app.cjs'), [
        "const http = require('node:http');",
        "const server = http.createServer((request, response) => response.end('fixture app'));",
        "server.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + server.address().port));",
      ].join('\n'));
      const output = vi.fn();
      app = await ensureApp(folder, { manager: 'npm', name: 'dev', defaultPort: 3000 }, undefined, controller.signal, output, 15_000);
      expect(app?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(app?.stop).toBeTypeOf('function');
      const response = await fetch(app!.url);
      expect(await response.text()).toBe('fixture app');
      expect(output).toHaveBeenCalledWith(`App ready at ${app!.url}.`);
      await expect(ensureApp(folder, undefined, app!.url, controller.signal, output)).resolves.toEqual({ url: app!.url });
      app?.stop?.();
      await vi.waitFor(async () => {
        await expect(fetch(app!.url, { signal: AbortSignal.timeout(200) })).rejects.toThrow();
      }, { timeout: 5_000 });
    } finally {
      controller.abort();
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 25_000);

  it('does not run a project when the test has already been stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    const output = vi.fn();
    await expect(ensureApp('.', undefined, undefined, controller.signal, output)).resolves.toBeUndefined();
    expect(output).not.toHaveBeenCalled();
  });
});
