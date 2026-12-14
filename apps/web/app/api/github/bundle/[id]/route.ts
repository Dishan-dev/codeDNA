import { githubImporter } from '@/lib/server/github-import';
import { hostedAi } from '@/lib/server/hosted-ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** The lesson bundle of an imported repo, while this server still has it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bundle = await githubImporter.load(id);
  if (!bundle) return Response.json({ error: { code: 'not_found', message: 'This repo isn’t imported on this server.' } }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(bundle, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

/** The explanation uses the same cached public bundle as this route's GET. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return hostedAi.post(request, () => githubImporter.load(id));
}
