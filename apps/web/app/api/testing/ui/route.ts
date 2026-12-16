import type { NextRequest } from 'next/server';
import { HOSTED_TESTING_DEVELOPMENT_MESSAGE, hostedTestingInDevelopment } from '@/lib/developer-mode';
import { hostedUiRun, hostedUiStatus } from '@/lib/server/hosted-ui';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 45;

export function GET() {
  if (!hostedTestingInDevelopment()) return hostedUiStatus();
  return Response.json({ enabled: false, selfService: false, development: true }, { headers: { 'Cache-Control': 'no-store' } });
}

export function POST(request: NextRequest) {
  if (!hostedTestingInDevelopment()) return hostedUiRun(request);
  return Response.json({ error: HOSTED_TESTING_DEVELOPMENT_MESSAGE }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
