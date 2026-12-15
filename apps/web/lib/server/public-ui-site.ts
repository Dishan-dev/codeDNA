import { Resolver } from 'node:dns/promises';
import { Agent, request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { ReadUiResource } from './deployed-ui';

const privateRanges = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) privateRanges.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  privateRanges.addSubnet(address, bits, 'ipv6');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export const UI_PROOF_PATH = '/.well-known/codedna-verify.txt';

export function publicUiOrigin(origin: string) {
  const url = new URL(origin);
  const host = url.hostname;
  return url.protocol === 'https:' && !url.port && !isIP(host) && host.length <= 253 && host.includes('.')
    && host.split('.').every((name) => name.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name));
}

export function isPublicUiAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !privateRanges.check(address, 'ipv4');
  return family === 6 && globalIpv6.check(address, 'ipv6') && !privateRanges.check(address, 'ipv6');
}

const browserHeaders = ['accept', 'accept-language', 'cookie', 'origin', 'referer', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site', 'user-agent'];
const skippedHeaders = new Set(['connection', 'content-length', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/** Pin all HTTPS reads for this run to a public DNS answer while preserving TLS hostname verification. */
export async function openPublicUiSite(origin: string) {
  if (!publicUiOrigin(origin)) throw new Error('Expected a public HTTPS hostname.');
  const { hostname } = new URL(origin);
  const resolver = new Resolver({ timeout: 1_500, tries: 1 });
  const answers = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
  const addresses = answers.flatMap((answer) => answer.status === 'fulfilled' ? answer.value : []);
  const address = addresses[0];
  if (!address || !addresses.every(isPublicUiAddress)) throw new Error('Expected only public DNS addresses.');
  const family = isIP(address);
  const agent = new Agent({ keepAlive: true, maxSockets: 8 });
  let remaining = 16 * 1024 * 1024;

  const read: ReadUiResource = (url, method, incoming = {}) => {
    if (url.origin !== origin || !['GET', 'HEAD'].includes(method)) throw new Error('Request outside the verified site.');
    const limit = url.pathname === UI_PROOF_PATH ? 1_024 : 4 * 1024 * 1024;
    const headers = { ...Object.fromEntries(browserHeaders.flatMap((name) => incoming[name] ? [[name, incoming[name]]] : [])), 'accept-encoding': 'identity' };
    return new Promise((resolve, reject) => {
      const request = httpsRequest(url, {
        agent, family, method, headers, signal: AbortSignal.timeout(4_000),
        lookup: (_, options, done) => {
          if (options.all) done(null, [{ address, family }]);
          else done(null, address, family);
        },
      }, (response) => {
        const parts: Buffer[] = [];
        let received = 0;
        response.on('error', reject);
        response.on('data', (chunk: Buffer) => {
          received += chunk.length;
          remaining -= chunk.length;
          if (received > limit || remaining < 0) {
            response.destroy(new Error('Site response exceeded the check size limit.'));
            return;
          }
          parts.push(chunk);
        });
        response.on('end', () => {
          const headers = Object.fromEntries(Object.entries(response.headers).flatMap(([name, value]) => {
            if (value === undefined || skippedHeaders.has(name)) return [];
            return [[name, Array.isArray(value) ? value.join(name === 'set-cookie' ? '\n' : ', ') : value]];
          }));
          resolve({ status: response.statusCode ?? 502, headers, body: Buffer.concat(parts) });
        });
      });
      request.on('error', reject);
      request.end();
    });
  };

  return { read, close: () => agent.destroy() };
}

export async function matchesPublicUiProof(read: ReadUiResource, origin: string, token: string) {
  const response = await read(new URL(UI_PROOF_PATH, origin), 'GET');
  return response.status === 200 && response.body.toString('utf8').trim() === token;
}

export async function verifyPublicUiSite(origin: string, token: string) {
  const site = await openPublicUiSite(origin);
  try {
    return await matchesPublicUiProof(site.read, origin, token);
  } finally {
    site.close();
  }
}
