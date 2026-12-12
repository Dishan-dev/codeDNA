import type { QaLiveRun, QaRunRequest } from '@codedna/shared';

/**
 * The local CodeDNA page's run API: the same one its Test buttons use. A run needs the page's
 * token, which only this computer can read (the server answers on localhost only).
 */
export class LocalRuns {
  private credentials: { token: string; showBrowser?: boolean } | undefined;

  /** `pageUrl` is the address `codedna` printed: http://localhost:<port>/r/<id>. */
  constructor(private readonly pageUrl: string) {}

  private get base(): string {
    const url = new URL(this.pageUrl);
    return `${url.origin}/api/local`;
  }

  private get id(): string {
    return encodeURIComponent(new URL(this.pageUrl).pathname.split('/').filter(Boolean).pop() ?? '');
  }

  private async session(): Promise<{ token: string; showBrowser?: boolean }> {
    if (this.credentials) return this.credentials;
    const answer = await fetch(`${this.base}/qa-session/${this.id}`, { signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error('This CodeDNA page can’t run tests.');
    this.credentials = (await answer.json()) as { token: string; showBrowser?: boolean };
    return this.credentials;
  }

  async start(request: QaRunRequest): Promise<QaLiveRun> {
    const session = await this.session();
    if (request.showBrowser && !session.showBrowser) throw new Error('Live Flow Checks need an updated CodeDNA CLI. Update the CLI used by “CodeDNA: Command” and try again.');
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
