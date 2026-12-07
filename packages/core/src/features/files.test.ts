import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { analyzeRepository } from '../analyze.js';
import { ownComment } from './files.js';

const source = (text: string) => ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

describe('the developer’s own words', () => {
  it('reads the comment at the top of a file, after "use client" and before the imports', () => {
    expect(ownComment(source("'use client';\n/**\n * The checkout form: collects the order and sends it to placeOrder.\n * @see orders.ts\n */\nimport { x } from 'y';\nexport function A() {}\n"))).toBe('The checkout form: collects the order and sends it to placeOrder.');
    expect(ownComment(source('// Shows the list of past orders for the signed-in customer.\nimport a from "b";\n'))).toBe('Shows the list of past orders for the signed-in customer.');
  });

  it('else reads the JSDoc on the default export or the first exported function', () => {
    expect(ownComment(source('import a from "b";\n/** Saves a new order and emails the customer. Called by the checkout form. More detail here. */\nexport default async function placeOrder() {}\n'))).toBe('Saves a new order and emails the customer. Called by the checkout form.');
    expect(ownComment(source('const x = 1;\n/** Looks up a coupon by its code and returns its discount. */\nexport async function findCoupon() {}\n'))).toBe('Looks up a coupon by its code and returns its discount.');
  });

  it('skips licence headers, tool comments and code left in comments', () => {
    expect(ownComment(source('/* eslint-disable no-console */\nimport a from "b";\nexport function A() {}\n'))).toBeUndefined();
    expect(ownComment(source('/**\n * Copyright 2026 Acme Inc. Licensed under MIT.\n */\nimport a from "b";\n'))).toBeUndefined();
    expect(ownComment(source('// const old = await fetch(url);\nimport a from "b";\n'))).toBeUndefined();
    expect(ownComment(source('import a from "b";\nexport function A() {}\n'))).toBeUndefined();
  });
});

describe('composed file summaries', () => {
  const app = analyzeRepository({
    schemaVersion: '1.0',
    id: 'demo',
    manifests: [{ path: 'package.json', content: '{ "dependencies": { "next": "15.0.0", "@prisma/client": "5.0.0" } }' }],
    files: Object.entries({
      'lib/db.ts': 'export const prisma = {} as any;\n',
      'app/api/subscribe/route.ts': [
        '/** Adds an email address to the newsletter list. */',
        "import { prisma } from '@/lib/db';",
        'export async function POST(request: Request) {',
        '  const { email, plan } = await request.json();',
        '  await prisma.subscriber.create({ data: { email, plan } });',
        '  return Response.json({ ok: true });',
        '}',
      ].join('\n'),
      'app/page.tsx': ["'use client';", 'export default function Home() {', '  async function subscribe() {', "    await fetch('/api/subscribe', { method: 'POST', body: JSON.stringify({ email: 'a@b.c', plan: 'pro' }) });", '  }', '  return <button onClick={subscribe}>Subscribe</button>;', '}'].join('\n'),
      'tsconfig.json': '{ "compilerOptions": { "jsx": "preserve", "paths": { "@/*": ["./*"] } } }',
    }).map(([path, content]) => ({ id: path, path, content })),
  });
  const role = (path: string) => app.fileRoles?.find((item) => item.path === path);

  it('puts the facts into a sentence: what it takes, what it does, the flows it is in', () => {
    expect(role('app/api/subscribe/route.ts')?.summary).toBe('On the server, it takes email and plan from the request and saves a new subscriber. Part of “Subscribe”.');
    expect(role('app/page.tsx')?.summary).toMatch(/^On the screen, it has the “Subscribe” button and sends a POST request to \/api\/subscribe\. Part of “Subscribe”\.$/);
  });

  it('keeps the developer’s own description beside it', () => {
    expect(role('app/api/subscribe/route.ts')?.comment).toBe('Adds an email address to the newsletter list.');
    expect(role('app/page.tsx')?.comment).toBeUndefined();
  });
});
