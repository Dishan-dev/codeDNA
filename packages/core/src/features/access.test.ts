import { describe, expect, it } from 'vitest';
import type { Feature } from '@codedna/shared';
import { loadFixture } from '../../fixtures/load.js';
import { analyzeRepository } from '../analyze.js';
import { classifyCondition, matcherPattern } from './access.js';

const snap = (files: Record<string, string>) => ({
  schemaVersion: '1.0' as const,
  id: 'demo',
  files: Object.entries(files).map(([path, content]) => ({ id: path, path, content })),
  manifests: [{ path: 'package.json', content: '{ "dependencies": { "next": "15.0.0", "next-auth": "5.0.0", "@prisma/client": "5.0.0" } }' }],
});
const TSCONFIG = '{ "compilerOptions": { "jsx": "preserve", "paths": { "@/*": ["./*"] } } }';
const gatesOf = (feature: Feature | undefined) => (feature?.gates ?? []).map((gate) => [gate.kind, gate.scope, gate.role ?? null, gate.onFail.redirect ?? gate.onFail.status ?? null]);
const data = (feature: Feature | undefined, stage: string) => feature?.steps.find((step) => step.stage === stage)?.data;
const names = (items: { name: string }[] | undefined) => (items ?? []).map((item) => item.name);

const app = analyzeRepository(
  snap({
    'middleware.ts': [
      "import { NextResponse } from 'next/server';",
      'export function middleware(request) {',
      "  const token = request.cookies.get('session');",
      "  if (!token) return NextResponse.redirect(new URL('/login', request.url));",
      '  return NextResponse.next();',
      '}',
      "export const config = { matcher: ['/dashboard/:path*', '/admin/:path*'] };",
    ].join('\n'),
    'lib/auth.ts': 'export async function auth() { return null as null | { user: { id: string; role: string } }; }\n',
    'lib/db.ts': 'export const prisma = {} as any;\n',
    'app/admin/layout.tsx': [
      "import { auth } from '@/lib/auth';",
      "import { redirect } from 'next/navigation';",
      'export default async function AdminLayout({ children }) {',
      '  const session = await auth();',
      "  if (session?.user.role !== 'admin') redirect('/');",
      '  return <section>{children}</section>;',
      '}',
    ].join('\n'),
    'app/admin/products/actions.ts': [
      "'use server';",
      "import { prisma } from '@/lib/db';",
      'export async function deleteProduct(formData: FormData) {',
      "  const id = String(formData.get('id'));",
      '  await prisma.product.delete({ where: { id } });',
      '}',
    ].join('\n'),
    'app/admin/products/page.tsx': [
      "import { deleteProduct } from './actions';",
      'export default function Page() {',
      '  return <form action={deleteProduct}><input name="id" /><button type="submit">Delete product</button></form>;',
      '}',
    ].join('\n'),
    'app/posts/actions.ts': [
      "'use server';",
      "import { auth } from '@/lib/auth';",
      "import { prisma } from '@/lib/db';",
      'export async function editPost(postId: string, title: string) {',
      '  const session = await auth();',
      '  const post = await prisma.post.findUnique({ where: { id: postId } });',
      '  if (session.user.id !== post.authorId) return { status: 403 };',
      '  await prisma.post.update({ where: { id: postId }, data: { title, updatedAt: new Date() } });',
      '}',
    ].join('\n'),
    'app/posts/[id]/edit-button.tsx': [
      "'use client';",
      "import { editPost } from '../actions';",
      'export function EditButton({ id }: { id: string }) {',
      "  return <button onClick={() => editPost(id, 'New')}>Save title</button>;",
      '}',
    ].join('\n'),
    'app/posts/[id]/page.tsx': ["import { EditButton } from './edit-button';", 'export default function Page({ params }) {', '  return <EditButton id={params.id} />;', '}'].join('\n'),
    'app/api/subscribe/route.ts': [
      "import { prisma } from '@/lib/db';",
      'export async function POST(request: Request) {',
      '  const { email, plan } = await request.json();',
      '  await prisma.subscriber.create({ data: { email, plan } });',
      '  return Response.json({ ok: true });',
      '}',
    ].join('\n'),
    'app/page.tsx': [
      "'use client';",
      'export default function Home() {',
      '  async function subscribe() {',
      "    await fetch('/api/subscribe', { method: 'POST', body: JSON.stringify({ email: 'a@b.c', plan: 'pro' }) });",
      '  }',
      '  return <button onClick={subscribe}>Subscribe</button>;',
      '}',
    ].join('\n'),
    'tsconfig.json': TSCONFIG,
  }),
);
const flow = (title: RegExp) => app.features.find((feature) => title.test(feature.title));

describe('gates: who can do what', () => {
  it('reads conditions as sign-in, role or owner checks', () => {
    expect(classifyCondition('!session')).toEqual({ kind: 'signed-in' });
    expect(classifyCondition("session?.user.role !== 'admin'")).toEqual({ kind: 'role', role: 'admin' });
    expect(classifyCondition('!user.isAdmin')).toEqual({ kind: 'role', role: 'admin' });
    expect(classifyCondition('session.user.id !== post.authorId')).toEqual({ kind: 'owner' });
    expect(classifyCondition('!parsed.success')).toBeUndefined();
  });

  it('matches middleware paths the way Next.js does', () => {
    expect(matcherPattern('/dashboard/:path*')!.test('/dashboard')).toBe(true);
    expect(matcherPattern('/dashboard/:path*')!.test('/dashboard/a/b')).toBe(true);
    expect(matcherPattern('/dashboard/:path*')!.test('/blog')).toBe(false);
    expect(matcherPattern('/((?!api|_next).*)')!.test('/shop')).toBe(true);
  });

  it('puts the middleware and the admin layout in front of an admin flow, and the database behind it', () => {
    expect(gatesOf(flow(/Delete product/))).toEqual([
      ['signed-in', 'middleware', null, '/login'],
      ['role', 'layout', 'admin', '/'],
      ['database', 'database', null, null],
    ]);
  });

  it('finds an owner check inside a flow, with its 403', () => {
    const gates = gatesOf(flow(/Save title/));
    expect(gates).toContainEqual(['owner', 'flow', null, 403]);
    expect(gates.some((gate) => gate[1] === 'middleware')).toBe(false);
  });

  it('leaves an open flow open, apart from the database', () => {
    expect(gatesOf(flow(/Subscribe/))).toEqual([['database', 'database', null, null]]);
  });

  it('marks the database gate as something CodeDNA can’t see', () => {
    expect(flow(/Delete product/)?.gates?.find((gate) => gate.kind === 'database')?.confidence).toBe('gap');
  });
});

describe('data on each step', () => {
  it('reads the form fields a form sends and the server function receives', () => {
    const remove = flow(/Delete product/);
    expect(names(remove?.steps[0]?.data?.out)).toEqual(['id']);
    expect(data(remove, 'server')?.in).toEqual([{ name: 'id', from: 'form', confidence: 'conventional' }]);
  });

  it('reads a fetch body, the route handler’s request.json() and the columns it saves', () => {
    const subscribe = flow(/Subscribe/);
    expect(names(data(subscribe, 'request')?.out)).toEqual(['email', 'plan']);
    expect(data(subscribe, 'server')?.in.map((item) => [item.name, item.from])).toEqual([
      ['email', 'body'],
      ['plan', 'body'],
    ]);
    expect(names(data(subscribe, 'database')?.in)).toEqual(['email', 'plan']);
  });

  it('reads server-function arguments and URL params', () => {
    const save = flow(/Save title/);
    expect(save?.steps[0]?.data?.in).toEqual([{ name: 'id', from: 'url', confidence: 'conventional' }]);
    expect(names(data(save, 'server')?.in)).toEqual(['postId', 'title']);
  });
});

describe('file roles', () => {
  it('gives each file in a flow a layer, a caption and its flows', () => {
    const roles = new Map((app.fileRoles ?? []).map((role) => [role.path, role]));
    expect(roles.get('app/api/subscribe/route.ts')).toMatchObject({ layer: 'server', caption: 'The /api/subscribe endpoint', receives: ['email', 'plan'] });
    expect(roles.get('app/admin/products/actions.ts')).toMatchObject({ layer: 'server', caption: 'Server code for products' });
    expect(roles.get('app/page.tsx')).toMatchObject({ layer: 'screen', caption: 'The home page' });
  });

  it('gives the shop fixture’s Place order its sign-in gate and the database gate', () => {
    const shop = analyzeRepository(loadFixture('shop-app'));
    const order = shop.features.find((item) => item.title === 'Place order');
    expect(order?.gates?.map((gate) => [gate.kind, gate.scope, gate.onFail.redirect ?? null])).toEqual([
      ['signed-in', 'flow', '/login'],
      ['database', 'database', null],
    ]);
  });
});

describe('sign-in gates need evidence', () => {
  const DB = "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n";
  const action = (body: string) =>
    analyzeRepository(snap({ 'tsconfig.json': TSCONFIG, 'lib/db.ts': DB, 'app/actions.ts': `'use server';\nimport { prisma } from '@/lib/db';\nimport { redirect } from 'next/navigation';\nexport async function go(id: string) {\n${body}\n  await prisma.note.update({ where: { id }, data: {} });\n}\n` })).features[0];

  it('does not call a check that a database record exists a sign-in check', () => {
    expect(gatesOf(action("  const user = await prisma.user.findUnique({ where: { id } });\n  if (!user) redirect('/');"))).toEqual([['database', 'database', null, null]]);
  });

  it('still counts a session read from the database, and a check on a sign-in call', () => {
    expect(gatesOf(action("  const session = await prisma.session.findUnique({ where: { id } });\n  if (!session) redirect('/login');"))[0]).toEqual(['signed-in', 'flow', null, '/login']);
    const authed = analyzeRepository(
      snap({ 'tsconfig.json': TSCONFIG, 'lib/db.ts': DB, 'app/actions.ts': "'use server';\nimport { auth } from 'next-auth';\nimport { redirect } from 'next/navigation';\nimport { prisma } from '@/lib/db';\nexport async function go(id: string) {\n  const user = await auth();\n  if (!user) redirect('/login');\n  await prisma.note.update({ where: { id }, data: {} });\n}\n" }),
    ).features[0];
    expect(gatesOf(authed)[0]).toEqual(['signed-in', 'flow', null, '/login']);
  });
});
