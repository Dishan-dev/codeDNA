/**
 * A small client for Google's Gemini API (generateContent over REST), so CodeDNA can use a
 * Gemini key without another SDK. Errors carry the HTTP status and retry delay, without the key
 * or request.
 */

export const GEMINI_DEFAULT_MODEL = 'gemini-3.6-flash';
export const HOSTED_GEMINI_DEFAULT_MODEL = 'gemini-3.1-flash-lite';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

type Env = Record<string, string | undefined>;

/** The Gemini key from the environment: GEMINI_API_KEY, or GOOGLE_API_KEY like Google's own tools. */
export function geminiKeyFrom(env: Env): string | undefined {
  return env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim() || undefined;
}

export function geminiModelFrom(env: Env): string {
  return env.CODEDNA_GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
}

/**
 * Which provider the environment asks for. CODEDNA_AI_PROVIDER picks one by name; without it, a
 * Gemini key means Gemini, then an Anthropic key means Anthropic.
 */
export function chosenProvider(env: Env): 'anthropic' | 'gemini' | 'ollama' | undefined {
  const named = (env.CODEDNA_AI_PROVIDER ?? '').trim().toLowerCase();
  if (named === 'ollama' || named === 'gemini' || named === 'anthropic') return named;
  if (geminiKeyFrom(env)) return 'gemini';
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return 'anthropic';
  return undefined;
}

type GeminiTransport = 'timeout' | 'interrupted' | 'dns' | 'tls';

export class GeminiError extends Error {
  constructor(message: string, readonly status?: number, readonly retryAfterMs?: number, readonly transport?: GeminiTransport) {
    super(message);
    this.name = 'GeminiError';
  }
}

export interface GeminiRequest {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxOutputTokens: number;
  /** A JSON Schema the answer must follow; the reply text is then JSON. */
  schema?: object;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface GeminiReply {
  text: string;
  /** STOP, MAX_TOKENS, SAFETY, …, or BLOCKED when the prompt itself was refused. */
  finishReason: string;
  usage?: { input: number; output: number };
}

interface GeminiBody {
  candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> }; finishReason?: unknown }>;
  promptFeedback?: { blockReason?: unknown };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

/** Gemini 3 and later take a thinking level; low keeps short answers quick and cheap. */
const takesThinkingLevel = (model: string) => /^gemini-(?:[3-9]|\d{2,})/.test(model);

function retryDelay(value: string | null): number | undefined {
  if (!value) return undefined;
  const delay = /^\d+$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

function transportFailure(error: unknown): GeminiTransport | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as NodeJS.ErrnoException).code;
  if (error.name === 'TimeoutError') return 'timeout';
  if (code === 'ENOTFOUND') return 'dns';
  if (code && /^(?:ERR_TLS_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT)/.test(code)) return 'tls';
  if (code && ['EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code)) return 'interrupted';
  if (error instanceof AggregateError) {
    return error.errors.map(transportFailure).find((failure) => failure !== undefined);
  }
  return transportFailure(error.cause);
}

export async function callGemini(request: GeminiRequest): Promise<GeminiReply> {
  const generationConfig: Record<string, unknown> = { maxOutputTokens: request.maxOutputTokens };
  if (takesThinkingLevel(request.model)) generationConfig.thinkingConfig = { thinkingLevel: 'low' };
  if (request.schema) Object.assign(generationConfig, { responseMimeType: 'application/json', responseJsonSchema: request.schema });
  const timeout = AbortSignal.timeout(request.timeoutMs ?? 60_000);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  let body: GeminiBody;
  try {
    const response = await (request.fetch ?? fetch)(`${GEMINI_BASE}/models/${encodeURIComponent(request.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': request.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: [{ text: request.user }] }],
        generationConfig,
      }),
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new GeminiError(`Gemini answered ${response.status}.`, response.status, retryDelay(response.headers.get('retry-after')));
    }
    body = (await response.json()) as GeminiBody;
  } catch (error) {
    if (error instanceof GeminiError || error instanceof SyntaxError || request.signal?.aborted) throw error;
    if (timeout.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new GeminiError('Gemini took too long to answer.', undefined, undefined, 'timeout');
    }
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new GeminiError('The connection to Gemini failed.', undefined, undefined, transportFailure(error));
  }
  const usage = body.usageMetadata && {
    input: body.usageMetadata.promptTokenCount ?? 0,
    output: (body.usageMetadata.candidatesTokenCount ?? 0) + (body.usageMetadata.thoughtsTokenCount ?? 0),
  };
  const measured = usage ? { usage } : {};
  if (body.promptFeedback?.blockReason) return { text: '', finishReason: 'BLOCKED', ...measured };
  const candidate = body.candidates?.[0];
  // Thought summaries are marked; only the answer itself is kept.
  const text = (candidate?.content?.parts ?? []).flatMap((part) => (typeof part.text === 'string' && !part.thought ? [part.text] : [])).join('').trim();
  return { text, finishReason: typeof candidate?.finishReason === 'string' ? candidate.finishReason : 'STOP', ...measured };
}

/** Finish reasons that mean the model declined rather than ran out of room. */
export const geminiDeclined = (finishReason: string) => /^(?:BLOCKED|SAFETY|RECITATION|PROHIBITED_CONTENT|SPII|BLOCKLIST|IMAGE_SAFETY)$/.test(finishReason);

/** A plain reason for a failed Gemini call, without echoing anything secret. */
export function geminiProblem(error: unknown): string | undefined {
  if (!(error instanceof GeminiError)) return undefined;
  if (error.status === 400) return 'Gemini couldn’t take this request. If your key is new, check that it is a Gemini API key.';
  if (error.status === 401 || error.status === 403) return 'Your Gemini API key was refused. Check GEMINI_API_KEY.';
  if (error.status === 404) return 'That Gemini model wasn’t found. Check CODEDNA_GEMINI_MODEL.';
  if (error.status === 429) return 'Too many Gemini requests right now, or your quota ran out. Try again in a moment.';
  if (error.status === 503) return 'Gemini is temporarily unavailable (503). Try again in a moment.';
  if (error.transport === 'timeout') return 'Gemini took too long to answer. Try again in a moment.';
  if (error.transport === 'dns') return 'CodeDNA could not resolve the Gemini API address. Check your DNS or VPN settings.';
  if (error.transport === 'tls') return 'CodeDNA could not establish a secure connection to Gemini. Check your proxy or certificate settings.';
  if (error.transport === 'interrupted') return 'The connection to Gemini was interrupted. Try again in a moment.';
  if (error.status === undefined) return 'CodeDNA could not connect to the Gemini API. Try again in a moment.';
  return `Gemini had a problem (${error.status}). Try again.`;
}
