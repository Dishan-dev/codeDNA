import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalRuns } from './api.js';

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
});
