import { isIP } from 'node:net';
import { createRewordQueue, defaultQueueOptions, explain, explainProblem, explainProviderFrom } from '@codedna/node';
import { aiAnswerOf, aiPromptFor, readAiAsk, type RepoBundle } from '@codedna/shared';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const MAX_BODY_BYTES = 12_000;
const MAX_ACTIVE = 2;
const MINUTE = 60_000;

function ownPage(request: Request) {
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

async function requestBody(request: Request): Promise<{ ask?: unknown; snapshotId?: unknown; revision?: unknown; consent?: unknown } | undefined> {
  if (!request.body || Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return undefined;
  const reader = request.body.getReader();
  try {
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return undefined;
      }
      text += decoder.decode(value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    return value && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}

/** Guests can request wording from a public bundle that CodeDNA loaded, after reviewing the facts. */
export function createHostedAi(env: Record<string, string | undefined> = process.env, options: { now?: () => number; fetch?: typeof fetch } = {}) {
  const available = env.CODEDNA_HOSTED_AI === 'on'
    ? explainProviderFrom(env, { provider: 'gemini', model: env.CODEDNA_GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite' }, options.fetch ? { fetch: options.fetch } : {})
    : undefined;
  const provider = available && 'provider' in available ? available.provider : undefined;
  const queue = provider && createRewordQueue(provider, {
    ...defaultQueueOptions(provider.kind, env), rpm: 10, batchSize: 1, maxRetries: 0, timeoutMs: 12_000,
  }, explainProblem);
  const now = options.now ?? Date.now;
  const hits: { client: string; at: number }[] = [];
  let active = 0;

  return {
    status: () => Response.json(provider ? { enabled: true, provider: 'Google Gemini', model: provider.model } : { enabled: false }, { headers }),
    async post(request: Request, loadBundle: () => Promise<RepoBundle | undefined>) {
      if (!provider || !queue) return fail('Hosted AI is unavailable on this deployment.', 503);
      if (!ownPage(request)) return fail('Send the request from your CodeDNA lesson.', 403);
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return fail('Send the question as JSON.', 415);
      const body = await requestBody(request);
      if (body?.consent !== true) return fail('Review the facts and approve sending them to Gemini.', 400);
      const ask = readAiAsk(body.ask);
      if (typeof ask === 'string') return fail(ask, 400);
      const bundle = await loadBundle();
      if (!bundle || (bundle.source !== 'starter' && bundle.source !== 'github')) {
        return fail('This public project is unavailable. Reopen the project or import it again.', 404);
      }
      if (body.snapshotId !== bundle.plan.snapshotId || body.revision !== (bundle.revision ?? null)) {
        return fail('The project changed. Reload it to review the current facts.', 409);
      }
      const prompt = aiPromptFor(bundle, ask);
      if ('problem' in prompt) return fail(prompt.problem, 400);
      const fallback = (reason: string) => Response.json({ source: 'template', text: prompt.packet.template, reason }, { headers });
      const at = now();
      while (hits.length && hits[0]!.at <= at - 60 * MINUTE) hits.shift();
      // Vercel sets this header. Other deployments share the overall and anonymous limits.
      const forwarded = env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for') ?? '' : '';
      const client = isIP(forwarded) ? forwarded : 'anonymous';
      const minute = hits.filter((item) => item.at > at - MINUTE);
      if (hits.length >= 60 || minute.length >= 8 || minute.filter((item) => item.client === client).length >= 4) {
        return fallback('Hosted AI reached its request limit. Try again later.');
      }
      if (active >= MAX_ACTIVE) return fallback('Hosted AI is busy. Try again in a moment.');
      hits.push({ client, at });
      active += 1;
      try {
        const answer = await explain(prompt.packet, { provider, queue, limit: Infinity, commit: bundle.revision ?? bundle.plan.snapshotId });
        return Response.json(aiAnswerOf(answer), { headers });
      } catch {
        return fallback('The AI helper could not answer this time. Try again in a moment.');
      } finally {
        active -= 1;
      }
    },
  };
}

export const hostedAi = createHostedAi();
