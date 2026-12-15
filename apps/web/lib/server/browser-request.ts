export function ownPage(request: Request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (!origin || (site && site !== 'same-origin')) return false;
  try {
    const page = new URL(origin);
    // Next may normalize the route URL to an internal address behind a proxy.
    const host = request.headers.get('host') ?? new URL(request.url).host;
    return (page.protocol === 'http:' || page.protocol === 'https:') && page.host === host;
  } catch {
    return false;
  }
}

export async function readJsonObject(request: Request, maxBytes: number): Promise<Record<string, unknown> | undefined> {
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) return undefined;
  const reader = request.body.getReader();
  try {
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      text += decoder.decode(value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}
