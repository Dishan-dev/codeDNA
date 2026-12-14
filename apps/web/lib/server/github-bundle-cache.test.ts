import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RepoBundle } from '@codedna/shared';
import { expect, it } from 'vitest';
import { createRuntimeBundleCache } from './github-bundle-cache';

it('keeps large bundles in cache entries below Vercel’s item limit', async () => {
  const starter = JSON.parse(readFileSync(join(process.cwd(), 'public', 'starters', 'snackshop.json'), 'utf8')) as RepoBundle;
  const detail = randomBytes(1_500_000).toString('base64');
  const bundle: RepoBundle = { ...starter, source: 'github', id: 'gh-acme-shop', limitations: [detail] };
  const values = new Map<string, unknown>();
  const cache = createRuntimeBundleCache({
    get: async (key) => values.get(key) ?? null,
    async set(key, value) {
      expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThan(2_000_000);
      values.set(key, value);
    },
  });

  await cache.save(bundle);
  expect(values.size).toBeGreaterThan(2);
  expect((await cache.load(bundle.id))?.limitations[0] === detail).toBe(true);
  const chunk = [...values.keys()].find((key) => key.startsWith(`${bundle.id}:`));
  values.delete(chunk!);
  expect(await cache.load(bundle.id)).toBeUndefined();
});
