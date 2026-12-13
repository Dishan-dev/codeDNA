import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalRuns, localAppTitle } from './api.js';

const page = 'http://localhost:3737/r/local-demo';
const request = { url: 'http://localhost:3000', mode: 'full', showBrowser: true } as const;

describe('visible local flow runs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the CLI to use a visible browser when it supports it', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ token: 'session', showBrowser: true })).mockResolvedValueOnce(Response.json({ state: 'running' }, { status: 202 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(new LocalRuns(page).start(request)).resolves.toEqual({ state: 'running' });
    expect(fetcher).toHaveBeenNthCalledWith(2, 'http://localhost:3737/api/local/qa-run/local-demo', expect.objectContaining({ method: 'POST', body: JSON.stringify(request) }));
  });

  it('leaves an older CLI idle when it does not support a visible run', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ token: 'session' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(new LocalRuns(page).start(request)).rejects.toThrow(/updated CodeDNA CLI/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('checks page-discovery capability before sending the run', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ token: 'session', showBrowser: true }));
    vi.stubGlobal('fetch', fetcher);
    await expect(new LocalRuns(page).start({ ...request, discoverPages: true })).rejects.toThrow(/discover concrete flow pages/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('starts deeper checks only when the CLI supports them', async () => {
    const deep = { url: request.url, mode: 'full' as const, deep: true };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ token: 'old' })).mockResolvedValueOnce(Response.json({ token: 'new', deep: true })).mockResolvedValueOnce(Response.json({ state: 'running' }));
    vi.stubGlobal('fetch', fetcher);
    await expect(new LocalRuns(page).start(deep)).rejects.toThrow(/updated CodeDNA CLI/);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(new LocalRuns(page).start(deep)).resolves.toEqual({ state: 'running' });
    expect(fetcher).toHaveBeenNthCalledWith(3, 'http://localhost:3737/api/local/qa-run/local-demo', expect.objectContaining({ body: JSON.stringify(deep) }));
  });

  it('starts a look-only run on fixed pages with an older command override', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ token: 'session' })).mockResolvedValueOnce(Response.json({ state: 'running' }));
    vi.stubGlobal('fetch', fetcher);
    const look = { url: request.url, mode: 'look' as const, featureIds: ['one'] };
    await expect(new LocalRuns(page).start({ ...look, discoverPages: true }, true)).resolves.toEqual({ state: 'running' });
    expect(fetcher).toHaveBeenNthCalledWith(2, 'http://localhost:3737/api/local/qa-run/local-demo', expect.objectContaining({ body: JSON.stringify(look) }));
  });

  it('shows the title of the site answering at the selected address', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('<html><head><title> Different  workspace </title></head><body></body></html>', { headers: { 'content-type': 'text/html' } }));
    vi.stubGlobal('fetch', fetcher);
    await expect(localAppTitle(request.url)).resolves.toBe('Different workspace');
    expect(fetcher).toHaveBeenCalledWith(request.url, expect.objectContaining({ redirect: 'manual' }));
  });
});
