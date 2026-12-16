import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../next.config.mjs';
import { isOpenPath } from './developer-mode';

describe('developer mode', () => {
  it('keeps public help, privacy, the landing page and its files open', () => {
    for (const path of ['/', '/docs', '/privacy', '/developer-mode', '/_next/static/chunks/main.js', '/starters/index.json', '/icon.svg', '/apple-icon']) expect(isOpenPath(path), path).toBe(true);
    for (const path of ['/r/snackshop', '/r/snackshop/learn/place-order', '/explore', '/projects', '/api/github/import', '/api/github/bundle/gh-acme-shop', '/api/x.json']) expect(isOpenPath(path), path).toBe(false);
  });
});

describe('hosted testing release mode', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('pauses only hosted browser testing in Vercel production', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('CODEDNA_DEVELOPER_MODE', 'off');
    vi.stubEnv('CODEDNA_HOSTED_TESTING_DEVELOPMENT', undefined);
    expect(config('phase-production-build').env).toEqual({
      CODEDNA_DEVELOPER_MODE_ACTIVE: '0',
      CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE: '1',
    });
    expect(config('phase-development-server').env.CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE).toBe('0');
    vi.stubEnv('CODEDNA_HOSTED_TESTING_DEVELOPMENT', 'off');
    expect(config('phase-production-build').env.CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE).toBe('0');
  });

  it('keeps preview builds available unless explicitly paused', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('CODEDNA_HOSTED_TESTING_DEVELOPMENT', undefined);
    expect(config('phase-production-build').env.CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE).toBe('0');
    vi.stubEnv('CODEDNA_HOSTED_TESTING_DEVELOPMENT', 'on');
    expect(config('phase-production-build').env.CODEDNA_HOSTED_TESTING_DEVELOPMENT_ACTIVE).toBe('1');
  });
});
