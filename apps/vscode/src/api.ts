import { readFlowTitleWording, type ExplainResult, type QaLiveRun, type QaRunRequest } from '@codedna/shared';

interface LocalSession {
  token: string;
  showBrowser?: boolean;
  discoverPages?: boolean;
  deep?: boolean;
}

/**
 * The local CodeDNA page's run API: the same one its Test buttons use. A run needs the page's
 * token, which only this computer can read (the server answers on localhost only).
 */
export class LocalRuns {
  private credentials: LocalSession | undefined;

  /** `pageUrl` is the address `codedna` printed: http://localhost:<port>/r/<id>. */
  constructor(private readonly pageUrl: string) {}

  private get base(): string {
    const url = new URL(this.pageUrl);
    return `${url.origin}/api/local`;
  }

  private get id(): string {
    return encodeURIComponent(new URL(this.pageUrl).pathname.split('/').filter(Boolean).pop() ?? '');
  }

  private async session(): Promise<LocalSession> {
    if (this.credentials) return this.credentials;
    const answer = await fetch(`${this.base}/qa-session/${this.id}`, { signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error('This CodeDNA page can’t run tests.');
    this.credentials = (await answer.json()) as LocalSession;
    return this.credentials;
  }

  async start(request: QaRunRequest, allowLegacyPages = false): Promise<QaLiveRun> {
    const session = await this.session();
    if (request.deep && !session.deep) throw new Error('Deeper checks need an updated CodeDNA CLI. Update the CLI used by “CodeDNA: Command” and try again.');
    if (request.showBrowser && !session.showBrowser) throw new Error('Live Flow Checks need an updated CodeDNA CLI. Update the CLI used by “CodeDNA: Command” and try again.');
    if (request.discoverPages && !session.discoverPages) {
      if (!allowLegacyPages) throw new Error('Update the CLI used by “CodeDNA: Command” to discover concrete flow pages.');
      const fixedPages = { ...request };
      delete fixedPages.discoverPages;
      request = fixedPages;
    }
    const answer = await fetch(`${this.base}/qa-run/${this.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codedna-token': session.token },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await answer.json().catch(() => ({}))) as QaLiveRun & { error?: string };
    if (!answer.ok) throw new Error(body.error ?? `The run didn’t start (${answer.status}).`);
    return body;
  }

  async status(): Promise<QaLiveRun> {
    const answer = await fetch(`${this.base}/qa-run/${this.id}`, { signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error(`CodeDNA stopped answering (${answer.status}).`);
    return (await answer.json()) as QaLiveRun;
  }

  async flowWording(featureId: string): Promise<ExplainResult | undefined> {
    const { token } = await this.session();
    const response = await fetch(`${this.base}/explain/${this.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codedna-token': token },
      body: JSON.stringify({ kind: 'flow-title', featureId }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) return undefined;
    const result = await response.json() as ExplainResult;
    if (result.source === 'template') return result;
    return (result.source === 'ai' || result.source === 'cache') && typeof result.text === 'string' && readFlowTitleWording(result.text) ? result : undefined;
  }

  async stop(): Promise<void> {
    const { token } = await this.session();
    const answer = await fetch(`${this.base}/qa-run/${this.id}/stop`, { method: 'POST', headers: { 'x-codedna-token': token }, signal: AbortSignal.timeout(5_000) });
    if (!answer.ok) throw new Error(`CodeDNA couldn’t stop the run (${answer.status}).`);
  }
}

/** Is something answering at this address? Quick, for finding the app on localhost. */
export async function answers(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel().catch(() => undefined);
    return response.status > 0;
  } catch {
    return false;
  }
}

/** Read the existing app’s page title so the confirmation can show which site answered. */
export async function localAppTitle(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2_000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const stream = response.body?.getReader();
    if (!stream) return undefined;
    const decoder = new TextDecoder();
    let html = '';
    try {
      while (html.length < 32_768) {
        const { value, done } = await stream.read();
        if (done) break;
        html += decoder.decode(value.subarray(0, 32_768 - html.length), { stream: true });
        const title = /<title\b[^>]*>([^<]*)<\/title\s*>/i.exec(html)?.[1];
        if (title) return title.replace(/\s+/g, ' ').trim().slice(0, 160);
        if (/<\/head\s*>/i.test(html)) break;
      }
      return undefined;
    } finally {
      await stream.cancel().catch(() => undefined);
    }
  } catch {
    return undefined;
  }
}
