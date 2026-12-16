import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUiSiteStore } from './deployed-ui-store';

const setup = (result: Response) => {
  const http = vi.fn<typeof fetch>().mockResolvedValue(result);
  vi.stubGlobal('fetch', http);
  return { http, store: createUiSiteStore({ url: 'https://redis.example', token: 'example-token' }) };
};

describe('shared hosted-testing storage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('applies the visitor, site and global limits with one Redis command', async () => {
    const { http, store } = setup(Response.json({ result: 1 }));
    await expect(store.allowRun(new Request('https://codedna.example/testing'), 'visitor', 'https://site.example')).resolves.toBe(true);
    const [url, request] = http.mock.calls[0]!;
    expect(url).toBe('https://redis.example');
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer example-token' } });
    const args = JSON.parse(String(request!.body));
    expect(args).toEqual(['EVAL', expect.any(String), 3, expect.stringContaining(':visitor:'), expect.stringContaining(':origin:'), expect.stringMatching(/:all$/), 5, 10, 60, 900]);
    expect(JSON.stringify(args)).not.toContain('site.example');
  });

  it('does not approve a run when the quota or storage denies it', async () => {
    const { http, store } = setup(Response.json({ result: 0 }));
    const request = new Request('https://codedna.example/testing');
    await expect(store.allowRun(request, 'visitor', 'https://site.example')).resolves.toBe(false);
    http.mockResolvedValueOnce(Response.json({ error: 'database unavailable' }, { status: 503 }));
    await expect(store.allowRun(request, 'visitor', 'https://site.example')).rejects.toThrow(/storage is unavailable/);
  });
});
