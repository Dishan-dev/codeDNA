import { NextResponse } from 'next/server';
import { checkDeployedUi, deployedUiTarget, getDeployedUiConfig } from '@/lib/server/deployed-ui';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let running = false;

export function GET() {
  return NextResponse.json({ enabled: Boolean(getDeployedUiConfig()) });
}

export async function POST(request: Request) {
  const config = getDeployedUiConfig();
  if (!config) return NextResponse.json({ error: 'The hosted browser runner isn’t configured.' }, { status: 503 });
  if (!request.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({ error: 'Send the URL as JSON.' }, { status: 415 });
  const body: unknown = await request.json().catch(() => null);
  const url = body && typeof body === 'object' && 'url' in body ? body.url : undefined;
  if (typeof url !== 'string' || url.length > 2_048) return NextResponse.json({ error: 'Enter a deployed site’s HTTPS URL.' }, { status: 400 });
  const target = deployedUiTarget(url, config.origins);
  if ('problem' in target) return NextResponse.json({ error: target.problem }, { status: 400 });
  if (running) return NextResponse.json({ error: 'The browser is busy. Try again in a moment.' }, { status: 429 });

  running = true;
  try {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.connect(config.endpoint, { timeout: 6_000 }).catch(() => undefined);
    if (!browser) return NextResponse.json({ error: 'Couldn’t connect to the hosted browser runner.' }, { status: 502 });
    try {
      return NextResponse.json(await checkDeployedUi(browser, target.url));
    } finally {
      await browser.close().catch(() => undefined);
    }
  } catch {
    return NextResponse.json({ error: 'The test browser couldn’t finish. Try again in a moment.' }, { status: 502 });
  } finally {
    running = false;
  }
}
