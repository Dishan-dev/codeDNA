import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { isPublicUiAddress, openPublicUiSite, publicUiOrigin } from './public-ui-site';

const dns = vi.hoisted(() => ({ v4: vi.fn(), v6: vi.fn() }));
const https = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ Resolver: class { resolve4 = dns.v4; resolve6 = dns.v6; } }));
vi.mock('node:https', async (original) => ({ ...await original<typeof import('node:https')>(), request: https.request }));

describe('public browser network scope', () => {
  it('accepts a public HTTPS hostname at the default port', () => {
    expect(publicUiOrigin('https://app.example.com')).toBe(true);
    expect(publicUiOrigin('https://app.example.com:8443')).toBe(false);
    expect(publicUiOrigin('https://127.0.0.1')).toBe(false);
  });

  it('filters local, special-use and mapped addresses', () => {
    for (const address of ['127.0.0.1', '172.16.0.9', '100.64.0.1', '169.254.1.1', '::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001:db8::1', 'fe80::1']) {
      expect(isPublicUiAddress(address)).toBe(false);
    }
    expect(isPublicUiAddress('93.184.216.34')).toBe(true);
    expect(isPublicUiAddress('2606:4700::1111')).toBe(true);
  });

  it('rejects DNS with a private answer before connecting', async () => {
    dns.v4.mockResolvedValueOnce(['93.184.216.34']).mockResolvedValueOnce(['93.184.216.34']);
    dns.v6.mockResolvedValueOnce(['::1']);
    await expect(openPublicUiSite('https://app.example.com')).rejects.toThrow(/public DNS/);
    dns.v6.mockResolvedValueOnce([]);
    const site = await openPublicUiSite('https://app.example.com');
    try {
      expect(() => site.read(new URL('https://other.example.com/'), 'GET')).toThrow(/outside the public site/);
      expect(() => site.read(new URL('https://app.example.com/'), 'POST')).toThrow(/outside the public site/);
    } finally {
      site.close();
    }
  });

  it('preserves the HTTPS site name and pins the actual connection to the approved address', async () => {
    dns.v4.mockResolvedValueOnce(['93.184.216.34']);
    dns.v6.mockResolvedValueOnce([]);
    https.request.mockImplementationOnce((url: URL, options, receive) => {
      expect(url.hostname).toBe('app.example.com');
      const lookup = vi.fn();
      options.lookup(url.hostname, { all: false }, lookup);
      expect(lookup).toHaveBeenCalledWith(null, '93.184.216.34', 4);
      return Object.assign(new EventEmitter(), {
        end() {
          receive(Object.assign(Readable.from([Buffer.from('hello')]), { statusCode: 200, headers: { 'content-type': 'text/plain' } }));
        },
      });
    });
    const site = await openPublicUiSite('https://app.example.com');
    try {
      const response = await site.read(new URL('https://app.example.com/docs'), 'GET');
      expect(response.body.toString()).toBe('hello');
    } finally {
      site.close();
    }
  });

});
