import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Two light inputs for test runs, read from the project folder only (nothing is run or built):
 * the request shapes in an OpenAPI/Swagger file, so the tester types valid data, and the list of
 * pages in Next.js's own route manifests, so a page the trace missed is still opened.
 */

/** What an OpenAPI file says about one field. */
export interface ApiField {
  type?: string;
  format?: string;
  enum?: unknown[];
  example?: unknown;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
}

const SPEC_FILES = ['openapi.json', 'swagger.json', 'public/openapi.json', 'public/swagger.json', 'docs/openapi.json', 'api/openapi.json', 'openapi/openapi.json'];
const MAX_SPEC_BYTES = 2_000_000;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

/** Follow a local `$ref` like `#/components/schemas/Order`, a few levels deep at most. */
function resolve(spec: Json, value: unknown, depth = 0): Json | undefined {
  if (!isObject(value) || depth > 6) return undefined;
  const ref = value.$ref;
  if (typeof ref !== 'string') return value;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = spec;
  for (const part of ref.slice(2).split('/')) node = isObject(node) ? node[part.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
  return resolve(spec, node, depth + 1);
}

function collect(spec: Json, schema: unknown, into: Map<string, ApiField>, depth = 0): void {
  const resolved = resolve(spec, schema);
  if (!resolved || depth > 3) return;
  for (const part of ['allOf', 'oneOf', 'anyOf'] as const) if (Array.isArray(resolved[part])) for (const item of resolved[part] as unknown[]) collect(spec, item, into, depth + 1);
  if (!isObject(resolved.properties)) return;
  for (const [name, raw] of Object.entries(resolved.properties)) {
    const property = resolve(spec, raw);
    if (!property || into.has(name.toLowerCase())) continue;
    if (property.type === 'object') {
      collect(spec, property, into, depth + 1);
      continue;
    }
    const field: ApiField = {};
    if (typeof property.type === 'string') field.type = property.type;
    if (typeof property.format === 'string') field.format = property.format;
    if (Array.isArray(property.enum) && property.enum.length) field.enum = property.enum.slice(0, 20);
    if (property.example !== undefined) field.example = property.example;
    else if (Array.isArray(property.examples) && property.examples.length) field.example = property.examples[0];
    if (typeof property.minLength === 'number') field.minLength = property.minLength;
    if (typeof property.maxLength === 'number') field.maxLength = property.maxLength;
    if (typeof property.minimum === 'number') field.minimum = property.minimum;
    into.set(name.toLowerCase(), field);
  }
}

/** Every request-body field the project's OpenAPI (3.x) or Swagger (2.0) JSON file describes. */
export function apiFieldsOf(spec: unknown): Map<string, ApiField> {
  const fields = new Map<string, ApiField>();
  if (!isObject(spec) || !isObject(spec.paths)) return fields;
  for (const item of Object.values(spec.paths)) {
    if (!isObject(item)) continue;
    for (const method of ['post', 'put', 'patch']) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const body = resolve(spec, operation.requestBody);
      if (body && isObject(body.content)) for (const media of Object.values(body.content)) if (isObject(media)) collect(spec, media.schema, fields);
      // Swagger 2.0: a body parameter, or formData parameters.
      for (const parameter of Array.isArray(operation.parameters) ? (operation.parameters as unknown[]) : []) {
        const resolved = resolve(spec, parameter);
        if (!resolved) continue;
        if (resolved.in === 'body') collect(spec, resolved.schema, fields);
        else if (resolved.in === 'formData' && typeof resolved.name === 'string') collect(spec, { properties: { [resolved.name]: resolved } }, fields);
      }
    }
  }
  return fields;
}

/** The project's OpenAPI or Swagger JSON file, if it has one where these files usually live. */
export async function readApiFields(root: string): Promise<{ file: string; fields: Map<string, ApiField> } | undefined> {
  for (const file of SPEC_FILES) {
    try {
      const text = await readFile(join(root, file), 'utf8');
      if (text.length > MAX_SPEC_BYTES) continue;
      const fields = apiFieldsOf(JSON.parse(text));
      if (fields.size) return { file, fields };
    } catch {
      // Not there, or not readable JSON: try the next place.
    }
  }
  return undefined;
}

/**
 * A valid value for a form field from the API's own description of it: its example, its first
 * allowed value, or one shaped by its format and limits. Undefined when the file says nothing useful.
 */
export function specValue(name: string, fields: ReadonlyMap<string, ApiField> | undefined, serial: number): string | undefined {
  const field = fields?.get(name.replace(/^\d+_/, '').toLowerCase());
  if (!field) return undefined;
  if (typeof field.example === 'string' || typeof field.example === 'number' || typeof field.example === 'boolean') return String(field.example);
  if (field.enum?.length && (typeof field.enum[0] === 'string' || typeof field.enum[0] === 'number')) return String(field.enum[0]);
  switch (field.format) {
    case 'email':
      return `qa+${serial}@example.test`;
    case 'uuid':
      return '00000000-0000-4000-8000-000000000001';
    case 'date':
      return '2030-01-15';
    case 'date-time':
      return '2030-01-15T10:00:00Z';
    case 'uri':
    case 'url':
      return 'https://example.test';
    default:
      break;
  }
  if (field.type === 'integer' || field.type === 'number') return String(Math.max(field.minimum ?? 1, 1));
  if (field.type === 'string' && field.minLength && field.minLength > 7) return 'QA test '.padEnd(field.minLength, 'x').slice(0, field.maxLength ?? field.minLength);
  return undefined;
}

/** `/(shop)/cart/page` → `/cart`; route handlers, internals, slots and [params] are left out. */
function pageOf(key: string): string | undefined {
  if (!/\/page$/.test(key) && /\/(?:route|layout|default|loading|error|not-found)$/.test(key)) return undefined;
  const path = key.replace(/\/page$/, '') || '/';
  const parts = path.split('/').filter((part) => part && !/^\(.*\)$/.test(part) && !part.startsWith('@'));
  if (parts.some((part) => part.startsWith('_') || part.includes('['))) return undefined;
  const route = `/${parts.join('/')}`;
  return route.startsWith('/api/') || route === '/api' ? undefined : route;
}

/**
 * The pages Next.js itself lists for the built or running app (App Router and Pages Router), so
 * no route is missed. Read from `.next/` only when it is there; nothing is built or run for it.
 */
export async function readManifestPages(root: string): Promise<string[]> {
  const pages = new Set<string>();
  const read = async (file: string) => {
    try {
      return JSON.parse(await readFile(join(root, '.next', file), 'utf8')) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const routes = await read('app-path-routes-manifest.json');
  for (const value of Object.values(routes ?? {})) if (typeof value === 'string') pages.add(pageOf(`${value}/page`) ?? '');
  const app = await read('server/app-paths-manifest.json');
  for (const key of Object.keys(app ?? {})) if (key.endsWith('/page')) pages.add(pageOf(key) ?? '');
  const legacy = await read('server/pages-manifest.json');
  for (const key of Object.keys(legacy ?? {})) pages.add(pageOf(`${key}/page`) ?? '');
  pages.delete('');
  return [...pages].sort();
}
