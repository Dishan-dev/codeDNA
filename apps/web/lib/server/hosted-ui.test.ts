import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
function send(url: string, cookie?: string, action?: 'verify') {
  return hostedUiRun(new NextRequest('https://codedna.example/api/testing/ui', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://codedna.example', ...(cookie ? { Cookie: cookie } : {}) },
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
    expect(services.run).toHaveBeenCalledWith(expect.anything(), `${address}/checkout`, expect.any(Function));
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
});
