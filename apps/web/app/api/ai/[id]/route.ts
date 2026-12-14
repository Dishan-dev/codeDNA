import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepoBundle } from '@codedna/shared';
import { hostedAi } from '@/lib/server/hosted-ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export function GET() {
  return hostedAi.status();
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return hostedAi.post(request, async () => {
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id) || id === 'index') return undefined;
    const text = await readFile(join(process.cwd(), 'public', 'starters', `${id}.json`), 'utf8').catch(() => undefined);
    if (!text) return undefined;
    const bundle = JSON.parse(text) as RepoBundle;
    return bundle.source === 'starter' && bundle.id === id ? bundle : undefined;
  });
}
