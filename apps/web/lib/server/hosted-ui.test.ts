import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JSON_LINES, readJsonLines } from '../json-lines';
import type { UiProgressEvent, UiRunEvent } from './deployed-ui';
import { hostedUiRun, hostedUiStatus } from './hosted-ui';

const services = vi.hoisted(() => ({
  proofs: new Map<string, string>(),
  challenges: new Map<string, string>(),
  proofMatches: vi.fn(),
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
    proof: async (session: string, origin: string) => services.proofs.get(session + origin) ?? null,
    challenge: async (session: string, origin: string) => {
      const key = session + origin;
      const value = services.challenges.get(key) ?? `test-token-${services.challenges.size}`;
      services.challenges.set(key, value);
      return value;
    },
    readChallenge: async (session: string, origin: string) => services.challenges.get(session + origin) ?? null,
    verify: async (session: string, origin: string, token: string) => {
      services.proofs.set(session + origin, token);
      services.challenges.delete(session + origin);
      return true;
    },
    revoke: async (session: string, origin: string) => services.proofs.delete(session + origin),
    allow: services.allow,
    reserveBrowser: services.reserve,
    releaseBrowser: services.release,
  }),
}));
vi.mock('./public-ui-site', async (original) => ({
  ...await original<typeof import('./public-ui-site')>(),
  openPublicUiSite: services.openSite,
  verifyPublicUiSite: services.proofMatches,
  matchesPublicUiProof: services.proofMatches,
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
    services.proofs.clear();
    services.challenges.clear();
    services.proofMatches.mockResolvedValue(true);
    services.openSite.mockResolvedValue({ read: vi.fn(), close: services.close });
    services.connect.mockResolvedValue({ close: async () => undefined });
    services.run.mockResolvedValue({ url: address, pages: [] });
    services.allow.mockResolvedValue(true);
    services.reserve.mockResolvedValue('lease');
    services.release.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('enables public registration with a runner and shared storage', async () => {
    expect(await hostedUiStatus().json()).toEqual({ enabled: true, selfService: true });
    vi.stubEnv('CODEDNA_UI_REDIS_TOKEN', '');
    expect(await hostedUiStatus().json()).toEqual({ enabled: false, selfService: false });
  });

  it('verifies an unlisted origin and remembers it only for the same browser', async () => {
    const requested = await send(`${address}/first`);
    expect(requested.status).toBe(409);
    const cookie = requested.headers.get('set-cookie')!;
    expect(cookie.split(/;\s*/)).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=strict']));
    const session = cookie.split(';')[0];
    const challenge = await requested.json();
    expect(challenge).toMatchObject({ verification: { path: '/.well-known/codedna-verify.txt', token: 'test-token-0' } });
    expect(services.connect).not.toHaveBeenCalled();

    services.proofMatches.mockResolvedValueOnce(false);
    expect((await send(address, session, 'verify')).status).toBe(422);
    expect((await send(address, session, 'verify')).status).toBe(200);
    expect(services.proofMatches).toHaveBeenCalledWith(address, challenge.verification.token);
    expect(services.connect).not.toHaveBeenCalled();
    expect((await send(address)).status).toBe(409);
    expect((await send('https://other.example.com', session)).status).toBe(409);

    expect((await send(`${address}/checkout`, session)).status).toBe(200);
    expect(services.run).toHaveBeenCalledWith(expect.anything(), `${address}/checkout`, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(services.release).toHaveBeenCalledWith('lease');
    expect(services.close).toHaveBeenCalledOnce();

    // Removing the public proof revokes access before the browser is opened again.
    services.proofMatches.mockResolvedValueOnce(false);
    expect((await send(address, session)).status).toBe(409);
    expect(services.connect).toHaveBeenCalledOnce();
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
