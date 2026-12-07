import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fieldNamesOf } from './browser.js';
import { apiFieldsOf, readApiFields, readManifestPages, specValue } from './inputs.js';

const dirs: string[] = [];
const folder = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'codedna-inputs-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
};
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('request recording', () => {
  it('keeps the field names a request carried, never the values', () => {
    expect(fieldNamesOf('{"email":"qa@example.test","password":"x"}', 'application/json')).toEqual(['email', 'password']);
    expect(fieldNamesOf('email=qa%40example.test&plan=pro', 'application/x-www-form-urlencoded')).toEqual(['email', 'plan']);
    const multipart = ['------x', 'Content-Disposition: form-data; name="$ACTION_ID_abc"', '', '', '------x', 'Content-Disposition: form-data; name="1_productId"', '', 'pro_42', '------x', 'Content-Disposition: form-data; name="1_quantity"', '', '2', '------x--'].join('\r\n');
    expect(fieldNamesOf(multipart, 'multipart/form-data; boundary=----x')).toEqual(['productId', 'quantity']);
    expect(fieldNamesOf('[{"code":"SAVE10"}]', 'text/plain;charset=UTF-8')).toEqual(['code']);
    expect(fieldNamesOf(null)).toEqual([]);
    expect(fieldNamesOf('not json {', 'application/json')).toEqual([]);
  });
});

describe('OpenAPI input', () => {
  const spec = {
    openapi: '3.1.0',
    paths: {
      '/api/subscribe': { post: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Subscribe' } } } } } },
      '/api/orders': { put: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { quantity: { type: 'integer', minimum: 2 }, address: { type: 'object', properties: { zip: { type: 'string', example: '10115' } } } } } } } } } },
    },
    components: { schemas: { Subscribe: { type: 'object', properties: { email: { type: 'string', format: 'email' }, plan: { type: 'string', enum: ['pro', 'free'] }, startsOn: { type: 'string', format: 'date' } } } } },
  };

  it('reads request-body fields, following $refs and nested objects', () => {
    const fields = apiFieldsOf(spec);
    expect([...fields.keys()].sort()).toEqual(['email', 'plan', 'quantity', 'startson', 'zip']);
  });

  it('gives valid values from the examples, allowed values, formats and limits', () => {
    const fields = apiFieldsOf(spec);
    expect(specValue('plan', fields, 1)).toBe('pro');
    expect(specValue('zip', fields, 1)).toBe('10115');
    expect(specValue('email', fields, 3)).toBe('qa+3@example.test');
    expect(specValue('startsOn', fields, 1)).toBe('2030-01-15');
    expect(specValue('1_quantity', fields, 1)).toBe('2');
    expect(specValue('nickname', fields, 1)).toBeUndefined();
  });

  it('finds the file where it usually lives, and reads Swagger 2.0 too', async () => {
    const swagger = { swagger: '2.0', paths: { '/login': { post: { parameters: [{ in: 'formData', name: 'username', type: 'string', example: 'qa-user' }] } } } };
    const found = await readApiFields(folder({ 'public/swagger.json': JSON.stringify(swagger) }));
    expect(found?.file).toBe('public/swagger.json');
    expect(specValue('username', found?.fields, 1)).toBe('qa-user');
    expect(await readApiFields(folder({ 'README.md': '# none' }))).toBeUndefined();
  });
});

describe('Next.js route manifests', () => {
  it('lists the pages Next.js knows, leaving out API routes, internals and [params]', async () => {
    const dir = folder({
      '.next/app-path-routes-manifest.json': JSON.stringify({ '/page': '/', '/(shop)/cart/page': '/cart', '/api/coupons/route': '/api/coupons' }),
      '.next/server/app-paths-manifest.json': JSON.stringify({ '/about/page': 'app/about/page.js', '/posts/[id]/page': 'x', '/_not-found/page': 'x', '/api/x/route': 'x' }),
      '.next/server/pages-manifest.json': JSON.stringify({ '/_app': 'x', '/legacy': 'x', '/api/old': 'x' }),
    });
    expect(await readManifestPages(dir)).toEqual(['/', '/about', '/cart', '/legacy']);
    expect(await readManifestPages(folder({}))).toEqual([]);
  });
});
