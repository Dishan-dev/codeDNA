import { NextResponse, type NextRequest } from 'next/server';
import { JSON_LINES } from '../json-lines';
import { ownPage, readJsonObject } from './browser-request';
import { checkDeployedUi, deployedUiTarget, getDeployedUiConfig, type UiProgressEvent, type UiRunEvent } from './deployed-ui';
import { createUiSiteStore, UI_SESSION_COOKIE, UI_SESSION_SECONDS, uiSession } from './deployed-ui-store';
import { openPublicUiSite, publicUiOrigin } from './public-ui-site';

const respond = <T>(value: T, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error: string, status: number) => respond({ error }, status);
const browserError = 'The test browser couldn’t finish. Try again in a moment.';

let privateRunActive = false;

function remember(request: NextRequest, response: NextResponse, session: string) {
  response.cookies.set(UI_SESSION_COOKIE, session, {
    path: '/api/testing/ui', sameSite: 'strict', httpOnly: true,
    secure: request.nextUrl.protocol === 'https:' || process.env.VERCEL === '1', maxAge: UI_SESSION_SECONDS,
  });
  return response;
}

export function hostedUiStatus() {
  const config = getDeployedUiConfig();
  return respond({ enabled: Boolean(config), selfService: Boolean(config?.redis) });
}

type BrowserRun = (signal: AbortSignal, progress?: (event: UiProgressEvent) => void) => Promise<Extract<UiRunEvent, { type: 'done' | 'error' }>>;

function streamRun(run: BrowserRun, requestSignal: AbortSignal, release: () => Promise<void>) {
  const client = new AbortController();
  const signal = AbortSignal.any([requestSignal, client.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: UiRunEvent) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      let outcome: Awaited<ReturnType<BrowserRun>>;
      try {
        outcome = await run(signal, send);
      } catch {
        outcome = { type: 'error', error: browserError };
      } finally {
        await release();
      }
      send(outcome);
      if (!client.signal.aborted) controller.close();
    },
    cancel() { client.abort(); },
  });
  return new NextResponse(stream, { headers: { 'Content-Type': `${JSON_LINES}; charset=utf-8`, 'Cache-Control': 'no-store, no-transform', 'X-Content-Type-Options': 'nosniff' } });
}

export async function hostedUiRun(request: NextRequest) {
  const config = getDeployedUiConfig();
  if (!config) return fail('The hosted browser runner isn’t configured.', 503);
  if (!ownPage(request)) return fail('Open the CodeDNA Testing page to start a check.', 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return fail('Send the URL as JSON.', 415);
  const body = await readJsonObject(request, 10_000);
  if (typeof body?.url !== 'string' || body.url.length > 2_048) return fail('Enter a deployed site’s HTTPS URL.', 400);
  if (body.action !== undefined && body.action !== 'verify') return fail('Unknown testing action.', 400);
  const target = deployedUiTarget(body.url, config.redis ? undefined : config.origins);
  if ('problem' in target) return fail(target.problem, 400);

  const store = config.redis ? createUiSiteStore(config.redis) : undefined;
  if (store && !publicUiOrigin(target.origin)) return fail('Enter a public site’s HTTPS domain on its default port.', 400);
  // A tab opened on a previous release may still have its old verification button visible.
  if (body.action === 'verify') return respond({ verified: true });
  const previousSession = request.cookies.get(UI_SESSION_COOKIE)?.value;
  const session = uiSession(previousSession);
  const withSession = (response: NextResponse) => store && session !== previousSession ? remember(request, response, session) : response;
  let lease: string | undefined;
  let privateRun = false;
  let site: Awaited<ReturnType<typeof openPublicUiSite>> | undefined;
  let streaming = false;
  const release = async () => {
    site?.close();
    if (lease && store) await store.releaseBrowser(lease).catch(() => undefined);
    if (privateRun) privateRunActive = false;
  };

  try {
    if (store) {
      if (!(await store.allowRun(request, session, target.origin))) return withSession(fail('This site or browser has reached the testing limit. Try again later.', 429));
      lease = await store.reserveBrowser();
      if (!lease) return withSession(fail('The hosted browsers are busy. Try again in a moment.', 429));
    } else {
      if (privateRunActive) return fail('The browser is busy. Try again in a moment.', 429);
      privateRun = privateRunActive = true;
    }

    if (store) {
      site = await openPublicUiSite(target.origin).catch(() => undefined);
      if (!site) return withSession(fail('CodeDNA couldn’t resolve a public address for this site.', 422));
    }

    const run: BrowserRun = async (signal, progress) => {
      try {
        signal.throwIfAborted();
        progress?.({ type: 'activity', message: 'Connecting to Playwright' });
        const { chromium } = await import('playwright-core');
        const browser = await chromium.connect(config.endpoint, { timeout: 6_000 }).catch(() => undefined);
        if (!browser) return { type: 'error', error: 'Couldn’t connect to the hosted browser runner.' };
        try {
          return { type: 'done', report: await checkDeployedUi(browser, target.url, site?.read, { progress, signal }) };
        } finally {
          await browser.close().catch(() => undefined);
        }
      } catch {
        return { type: 'error', error: browserError };
      }
    };
    if (request.headers.get('accept')?.split(',').some((type) => type.trim() === JSON_LINES)) {
      const response = withSession(streamRun(run, request.signal, release));
      streaming = true;
      return response;
    }
    const result = await run(request.signal);
    return withSession(result.type === 'done' ? respond(result.report) : fail(result.error, 502));
  } catch {
    return fail('Hosted testing could not reach its shared run limits. Try again in a moment.', 503);
  } finally {
    if (!streaming) await release();
  }
}
