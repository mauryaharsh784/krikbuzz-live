import type { Config } from '../config.ts';
import { llmConfigured } from '../config.ts';

export interface LlmOptions { json?: boolean; /** Extra tries after a transient failure, inside the same overall timeout. */ retries?: number }
export interface Llm { complete(system: string, user: string, opts?: LlmOptions): Promise<string> }

export class LlmError extends Error {
  transient: boolean; retryAfterMs: number; rateLimited: boolean; blocked: boolean;
  constructor(message: string, o: { transient?: boolean; retryAfterMs?: number; rateLimited?: boolean; blocked?: boolean } = {}) {
    super(message);
    this.transient = o.transient ?? false; this.retryAfterMs = o.retryAfterMs ?? 0; this.rateLimited = o.rateLimited ?? false; this.blocked = o.blocked ?? false;
  }
}

/** Models often wrap JSON in a code fence. Throws on anything that is not JSON. */
export const parseJson = (raw: string): unknown => JSON.parse(raw.replace(/^\s*```(?:json)?|```\s*$/g, '').trim());

const BASE = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
} as const;

// Moderation has to read abusive text, so Gemini's own filter must not swallow the request.
const GEMINI_SAFETY = ['HARASSMENT', 'HATE_SPEECH', 'SEXUALLY_EXPLICIT', 'DANGEROUS_CONTENT'].map((c) => ({ category: `HARM_CATEGORY_${c}`, threshold: 'BLOCK_NONE' }));
const BLOCKED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'content_filter']);
const MAX_TOKENS = 2048; // leaves room for models that spend output tokens on reasoning

/** Null when no provider is configured. Keys stay on the server and are never logged. */
export function createLlm(c: Config): Llm | null {
  if (!llmConfigured(c)) return null;
  const provider = c.LLM_PROVIDER!, key = c.LLM_API_KEY!, model = c.LLM_MODEL!;
  const base = (c.LLM_BASE_URL ?? BASE[provider]).replace(/\/+$/, '');
  const gemini = provider === 'gemini';

  async function request(system: string, user: string, json: boolean, signal: AbortSignal): Promise<string> {
    let res: Response;
    let body: any;
    try {
      res = await fetch(gemini ? `${base}/models/${encodeURIComponent(model)}:generateContent` : `${base}/chat/completions`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', ...(gemini ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` }) },
        body: JSON.stringify(gemini
          ? { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], safetySettings: GEMINI_SAFETY, generationConfig: { maxOutputTokens: MAX_TOKENS, ...(json ? { responseMimeType: 'application/json' } : {}) } }
          : { model, max_tokens: MAX_TOKENS, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...(json ? { response_format: { type: 'json_object' } } : {}) }),
      });
      if (!res.ok) {
        await res.body?.cancel();
        const after = Number(res.headers.get('retry-after'));
        throw new LlmError(`LLM provider returned ${res.status}`, {
          transient: res.status === 429 || res.status >= 500, rateLimited: res.status === 429, retryAfterMs: after > 0 ? after * 1000 : 0,
        });
      }
      body = await res.json();
    } catch (e) {
      if (e instanceof LlmError) throw e;
      throw new LlmError(signal.aborted ? 'LLM provider timed out' : 'LLM provider could not be reached', { transient: !signal.aborted });
    }
    const choice = gemini ? body?.candidates?.[0] : body?.choices?.[0];
    const reason: unknown = body?.promptFeedback?.blockReason ?? choice?.finishReason ?? choice?.finish_reason;
    if (BLOCKED.has(reason as string)) throw new LlmError('LLM provider blocked the content', { blocked: true });
    if (reason === 'MAX_TOKENS' || reason === 'length') throw new LlmError('LLM output was cut off');
    // Gemini marks reasoning parts with `thought`; they are not part of the answer.
    const text: unknown = gemini ? choice?.content?.parts?.filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('') : choice?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new LlmError('LLM provider returned no text');
    return text.trim();
  }

  return {
    async complete(system, user, { json = false, retries = 0 } = {}) {
      const deadline = Date.now() + c.LLM_TIMEOUT_MS;
      const signal = AbortSignal.timeout(c.LLM_TIMEOUT_MS);
      for (let attempt = 0; ; attempt++) {
        try { return await request(system, user, json, signal); } catch (e) {
          const wait = Math.max((e as LlmError).retryAfterMs, 250 * 2 ** attempt);
          if (!(e as LlmError).transient || attempt >= retries || Date.now() + wait >= deadline) throw e;
          await new Promise((r) => setTimeout(r, wait));
        }
      }
    },
  };
}
