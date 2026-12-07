import type { QaLiveRun } from '@codedna/shared';

/**
 * The local CodeDNA page's run API: the same one its Test buttons use. A run needs the page's
 * token, which only this computer can read (the server answers on localhost only).
 */
export class LocalRuns {
  private token: string | undefined;

  /** `pageUrl` is the address `codedna` printed: http://localhost:<port>/r/<id>. */
  constructor(private readonly pageUrl: string) {}

  private get base(): string {
    const url = new URL(this.pageUrl);
    return `${url.origin}/api/local`;
  }

  private get id(): string {
    return encodeURIComponent(new URL(this.pageUrl).pathname.split('/').filter(Boolean).pop() ?? '');
  }

  private async session(): Promise<string> {
    if (this.token) return this.token;
    const answer = await fetch(`${this.base}/qa-session/${this.id}`);
    if (!answer.ok) throw new Error('This CodeDNA page can’t run tests.');
    this.token = ((await answer.json()) as { token: string }).token;
    return this.token;
  }

  async start(request: { url: string; mode: 'look' | 'full'; featureIds?: string[] }): Promise<QaLiveRun> {
    const answer = await fetch(`${this.base}/qa-run/${this.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codedna-token': await this.session() },
      body: JSON.stringify(request),
    });
    const body = (await answer.json().catch(() => ({}))) as QaLiveRun & { error?: string };
    if (!answer.ok) throw new Error(body.error ?? `The run didn’t start (${answer.status}).`);
    return body;
  }

  async status(): Promise<QaLiveRun> {
    const answer = await fetch(`${this.base}/qa-run/${this.id}`);
    if (!answer.ok) throw new Error(`CodeDNA stopped answering (${answer.status}).`);
    return (await answer.json()) as QaLiveRun;
  }

  async stop(): Promise<void> {
    await fetch(`${this.base}/qa-run/${this.id}/stop`, { method: 'POST', headers: { 'x-codedna-token': await this.session() } }).catch(() => undefined);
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
