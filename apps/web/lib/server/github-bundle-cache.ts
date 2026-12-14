import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { getCache } from '@vercel/functions';
import type { RepoBundle } from '@codedna/shared';

export interface GitHubBundleCache {
  load(id: string): Promise<RepoBundle | undefined>;
  save(bundle: RepoBundle): Promise<void>;
}

type RuntimeCache = Pick<ReturnType<typeof getCache>, 'get' | 'set'>;
const compress = promisify(gzip);
const decompress = promisify(gunzip);
const TTL_SECONDS = 24 * 60 * 60;
// Base64 adds one third to the size. Each value must fit the platform's 2 MB item limit.
const CHUNK_BYTES = 1024 * 1024;

function readIndex(value: unknown) {
  if (!value || typeof value !== 'object') return undefined;
  const index = value as { version?: unknown; parts?: unknown };
  if (typeof index.version !== 'string' || typeof index.parts !== 'number' || !Number.isSafeInteger(index.parts) || index.parts < 1) return undefined;
  return { version: index.version, parts: index.parts };
}

function vercelCache(): RuntimeCache {
  const project = process.env.VERCEL_PROJECT_ID || process.env.VERCEL_PROJECT_PRODUCTION_URL || 'codedna';
  return getCache({ namespace: `${project}-github-bundles-v1` });
}

/** Share bundles between serverless instances without depending on their temporary files. */
export function createRuntimeBundleCache(cache: RuntimeCache = vercelCache()): GitHubBundleCache {
  return {
    async load(id) {
      const index = readIndex(await cache.get(id));
      if (!index) return undefined;
      const chunks = await Promise.all(Array.from({ length: index.parts }, (_, part) => cache.get(`${id}:${index.version}:${part}`)));
      if (!chunks.every((chunk): chunk is string => typeof chunk === 'string')) return undefined;
      const compressed = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk, 'base64')));
      const bundle = JSON.parse((await decompress(compressed)).toString('utf8')) as RepoBundle;
      return bundle.id === id && bundle.source === 'github' ? bundle : undefined;
    },
    async save(bundle) {
      const compressed = await compress(JSON.stringify(bundle));
      const version = randomUUID();
      const parts = Math.ceil(compressed.length / CHUNK_BYTES);
      await Promise.all(Array.from({ length: parts }, async (_, part) => {
        const offset = part * CHUNK_BYTES;
        const chunk = compressed.subarray(offset, offset + CHUNK_BYTES).toString('base64');
        const key = `${bundle.id}:${version}:${part}`;
        await cache.set(key, chunk, { ttl: TTL_SECONDS + 60 });
        if (await cache.get(key) !== chunk) throw new Error('A shared bundle part was not stored.');
      }));
      // Publish the pointer after the chunks are ready so readers see a complete version.
      await cache.set(bundle.id, { version, parts }, { ttl: TTL_SECONDS });
      if (readIndex(await cache.get(bundle.id))?.version !== version) throw new Error('The shared bundle index was not stored.');
    },
  };
}
