import { githubImporter, ImportError } from '@/lib/server/github-import';
import { hostedAi } from '@/lib/server/hosted-ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

/** The lesson bundle of an imported repo, while this server still has it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const bundle = await githubImporter.load(id);
    if (!bundle) return Response.json({ error: { code: 'not_found', message: 'This repo isn’t imported on this server.' } }, { status: 404, headers });
    return Response.json(bundle, { headers });
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
  }
}

/** The explanation uses the same cached public bundle as this route's GET. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    return await hostedAi.post(request, () => githubImporter.load(id));
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    return Response.json({ error: error.message }, { status: error.status, headers });
  }
}
