/**
 * A small client for Google's Gemini API (generateContent over REST), so CodeDNA can use a
 * Gemini key without another SDK. The key goes in a header, never in the URL, and errors carry
 * only the HTTP status, never the key or the request.
 */

export const GEMINI_DEFAULT_MODEL = 'gemini-3.6-flash';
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

export class GeminiError extends Error {
  constructor(message: string, readonly status?: number) {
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

export async function callGemini(request: GeminiRequest): Promise<GeminiReply> {
  const generationConfig: Record<string, unknown> = { maxOutputTokens: request.maxOutputTokens };
  if (takesThinkingLevel(request.model)) generationConfig.thinkingConfig = { thinkingLevel: 'low' };
  if (request.schema) Object.assign(generationConfig, { responseMimeType: 'application/json', responseJsonSchema: request.schema });
  const timeout = AbortSignal.timeout(request.timeoutMs ?? 60_000);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await (request.fetch ?? fetch)(`${GEMINI_BASE}/models/${encodeURIComponent(request.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': request.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: [{ text: request.user }] }],
        generationConfig,
      }),
      signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new GeminiError('Couldn’t reach Gemini.');
  }
  if (!response.ok) throw new GeminiError(`Gemini answered ${response.status}.`, response.status);
  const body = (await response.json()) as GeminiBody;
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
  if (error.status === undefined) return 'Couldn’t reach Gemini. Check your internet connection.';
  return `Gemini had a problem (${error.status}). Try again.`;
}
