import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JSON_LINES, readJsonLines } from '../json-lines';
import type { UiProgressEvent, UiRunEvent } from './deployed-ui';
import { hostedUiRun, hostedUiStatus } from './hosted-ui';

const services = vi.hoisted(() => ({
  openSite: vi.fn(),
  connect: vi.fn(),
  run: vi.fn(),
  close: vi.fn(),
  allow: vi.fn(),
  reserve: vi.fn(),
  release: vi.fn(),
}));

vi.mock('./deployed-ui-store', async (original) => ({
  ...await original<typeof import('./deployed-ui-store')>(),
  createUiSiteStore: () => ({
    allowRun: services.allow,
    reserveBrowser: services.reserve,
    releaseBrowser: services.release,
  }),
}));
vi.mock('./public-ui-site', async (original) => ({
  ...await original<typeof import('./public-ui-site')>(),
  openPublicUiSite: services.openSite,
}));
vi.mock('./deployed-ui', async (original) => ({ ...await original<typeof import('./deployed-ui')>(), checkDeployedUi: services.run }));
vi.mock('playwright-core', () => ({ chromium: { connect: services.connect } }));

const address = 'https://shop.example.com';
function send(url: string, cookie?: string, action?: 'verify', accept = 'application/json') {
  return hostedUiRun(new NextRequest('https://codedna.example/api/testing/ui', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Origin: 'https://codedna.example', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ url, action }),
  }));
}

describe('self-service hosted testing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CODEDNA_UI_BROWSER_WS', 'wss://runner.example/connect');
    vi.stubEnv('CODEDNA_UI_REDIS_URL', 'https://redis.example');
    vi.stubEnv('CODEDNA_UI_REDIS_TOKEN', 'testing-token');
    vi.stubEnv('CODEDNA_UI_TEST_ORIGINS', '');
    services.openSite.mockResolvedValue({ read: vi.fn(), close: services.close });
    services.connect.mockResolvedValue({ close: async () => undefined });
    services.run.mockResolvedValue({ url: address, pages: [] });
    services.allow.mockResolvedValue(true);
    services.reserve.mockResolvedValue('lease');
    services.release.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enables checks for public URLs with a runner and shared storage', async () => {
    expect(await hostedUiStatus().json()).toEqual({ enabled: true, selfService: true });
    vi.stubEnv('CODEDNA_UI_REDIS_TOKEN', '');
    expect(await hostedUiStatus().json()).toEqual({ enabled: false, selfService: false });
  });

  it('runs an unlisted public URL on the first request with pinned reads', async () => {
    const response = await send(address + '/checkout');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: address, pages: [] });
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    expect(services.allow).toHaveBeenCalledBefore(services.openSite);
    expect(services.openSite).toHaveBeenCalledWith(address);
    expect(services.run).toHaveBeenCalledWith(expect.anything(), address + '/checkout', expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(services.release).toHaveBeenCalledWith('lease');
    expect(services.close).toHaveBeenCalledOnce();
  });

  it('rejects private DNS before connecting to Playwright', async () => {
    services.openSite.mockRejectedValueOnce(new Error('Expected only public DNS addresses.'));
    expect((await send(address)).status).toBe(422);
    expect(services.connect).not.toHaveBeenCalled();
    expect(services.release).toHaveBeenCalledWith('lease');
  });

  it('keeps the configured origin restriction for private deployments', async () => {
    vi.stubEnv('CODEDNA_UI_REDIS_TOKEN', '');
    vi.stubEnv('CODEDNA_UI_TEST_ORIGINS', address);
    expect((await send('https://other.example.com')).status).toBe(400);
    expect(services.connect).not.toHaveBeenCalled();
    expect((await send(address)).status).toBe(200);
  });

  it('honors shared limits before accepting a public request', async () => {
    services.allow.mockResolvedValue(false);
    expect((await send(address)).status).toBe(429);
    expect(services.openSite).not.toHaveBeenCalled();
    expect(services.connect).not.toHaveBeenCalled();
  });

  it('streams browser activity before the report and holds the lease until the browser closes', async () => {
    vi.stubEnv('CODEDNA_UI_TEST_ORIGINS', address);
    let resolve!: () => void;
    const promise = new Promise<void>((finish) => { resolve = finish; });
    const browserClose = vi.fn().mockResolvedValue(undefined);
    services.connect.mockResolvedValueOnce({ close: browserClose });
    const check = { path: '/', status: 'passed', detail: 'Page loaded.', httpStatus: 200 } as const;
    services.run.mockImplementationOnce(async (_browser, _url, _read, { progress }: { progress: (event: UiProgressEvent) => void }) => {
      progress({ type: 'activity', message: 'Opening page', path: '/' });
      await promise;
      progress({ type: 'page', check });
      return { url: address, pages: [check] };
    });

    const response = await send(address, undefined, undefined, JSON_LINES);
    expect(response.headers.get('content-type')).toContain(JSON_LINES);
    const events = readJsonLines<UiRunEvent>(response);
    try {
      expect((await events.next()).value).toEqual({ type: 'activity', message: 'Connecting to Playwright' });
      expect((await events.next()).value).toEqual({ type: 'activity', message: 'Opening page', path: '/' });
      expect(services.release).not.toHaveBeenCalled();
      resolve();
      expect((await events.next()).value).toEqual({ type: 'page', check });
      expect((await events.next()).value).toEqual({ type: 'done', report: { url: address, pages: [check] } });
      expect((await events.next()).done).toBe(true);
      expect(browserClose).toHaveBeenCalledOnce();
      expect(services.release).toHaveBeenCalledWith('lease');
    } finally {
      resolve();
      await events.return(undefined);
    }
  });

  it('closes the browser and releases its lease when the visitor leaves', async () => {
    vi.stubEnv('CODEDNA_UI_TEST_ORIGINS', address);
    const browserClose = vi.fn().mockResolvedValue(undefined);
    services.connect.mockResolvedValueOnce({ close: browserClose });
    services.run.mockImplementationOnce(async (_browser, _url, _read, { signal, progress }: {
      signal: AbortSignal; progress: (event: UiProgressEvent) => void;
    }) => {
      progress({ type: 'activity', message: 'Opening page', path: '/' });
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      signal.throwIfAborted();
    });
    const events = readJsonLines<UiRunEvent>(await send(address, undefined, undefined, JSON_LINES));
    await events.next();
    expect((await events.next()).value).toMatchObject({ type: 'activity', path: '/' });
    await events.return(undefined);
    await vi.waitFor(() => {
      expect(browserClose).toHaveBeenCalledOnce();
      expect(services.release).toHaveBeenCalledExactlyOnceWith('lease');
    });
  });
});
