import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

export const UI_SESSION_COOKIE = 'codedna_ui_session';
export const UI_SESSION_SECONDS = 24 * 60 * 60;
const LIMIT_SECONDS = 15 * 60;
const LEASE_SECONDS = 60;
const MAX_BROWSERS = 3;
const prefix = `codedna:${process.env.VERCEL_PROJECT_ID ?? 'web'}:{ui-checks}`;

export const uiSession = (value?: string) => value && /^[A-Za-z0-9_-]{32}$/.test(value) ? value : randomBytes(24).toString('base64url');
const keyHash = (value: string) => createHash('sha256').update(value).digest('hex');

// Check and increment the origin, visitor and shared quota in one operation.
const QUOTA = `
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i]) then return 0 end
end
for _, key in ipairs(KEYS) do
  if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, ARGV[#KEYS + 1]) end
end
return 1`;

const LEASE = `
local now = tonumber(ARGV[1])
local duration = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
redis.call('ZADD', KEYS[1], now + duration * 1000, ARGV[4])
redis.call('EXPIRE', KEYS[1], duration)
return 1`;

const runLimits = [5, 10, 60] as const;

export function createUiSiteStore(config: { url: string; token: string }) {
  async function redis<T>(command: (string | number)[]): Promise<T> {
    const response = await fetch(config.url, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2_500),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    const body = await response.json() as { result?: T; error?: string };
    if (!response.ok || !('result' in body) || body.error) throw new Error('Hosted UI storage is unavailable.');
    return body.result as T;
  }

  const browsers = `${prefix}:active`;
  return {
    async allowRun(request: Request, session: string, origin: string) {
      const ip = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for') ?? '' : '';
      const visitor = isIP(ip) ? ip : session;
      const window = Math.floor(Date.now() / (LIMIT_SECONDS * 1_000));
      const scope = `${prefix}:quota:run:${window}`;
      return (await redis<number>(['EVAL', QUOTA, 3,
        `${scope}:visitor:${keyHash(visitor)}`, `${scope}:origin:${keyHash(origin)}`, `${scope}:all`,
        ...runLimits, LIMIT_SECONDS,
      ])) === 1;
    },
    async reserveBrowser() {
      const id = randomBytes(16).toString('hex');
      const acquired = await redis<number>(['EVAL', LEASE, 1, browsers, Date.now(), LEASE_SECONDS, MAX_BROWSERS, id]);
      return acquired === 1 ? id : undefined;
    },
    async releaseBrowser(id: string) {
      await redis<number>(['ZREM', browsers, id]);
    },
  };
}
