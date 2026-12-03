// backend/supabase/functions/generate-recipes/providers.ts
//
// The one network call that writes recipes. Each provider takes the system
// prompt (with the JSON schema written into it) and the user prompt, and
// returns the model's raw text for readRecipes() in generation.ts.
//
//   gemini (default): Google Gemini API, gemini-3.5-flash-lite. Free tier
//     available (limits are per Google Cloud project; see
//     https://aistudio.google.com/rate-limit). Key: GEMINI_API_KEY.
//   ollama: Ollama Cloud (https://ollama.com, paid) or your own Ollama server.
//
// No Deno globals in here except fetch, so it's easy to test with a fake fetch.

import { OUTPUT_SCHEMA } from './generation.ts';

export interface ProviderReply {
  text: string;
  /** 'length' when the reply was cut off (generation.ts readRecipes understands it). */
  doneReason: string | undefined;
  model: string;
}

/** A provider failure, already mapped to the app's error codes. */
export class ProviderError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export interface AskOptions {
  system: string;
  user: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}

const BUSY = new ProviderError(503, 'ai_busy', 'Lots of people are making recipes right now. Try again in a few minutes.');
const MISCONFIGURED = new ProviderError(503, 'not_configured', 'AI recipes aren’t set up correctly on this server');
const UNAVAILABLE = new ProviderError(502, 'ai_unavailable', 'The AI couldn’t make recipes right now. Try again.');
const REFUSED = new ProviderError(422, 'refused', 'The AI couldn’t help with that request. Try different ingredients or wording.');

// ============================================
// GEMINI
// ============================================

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

/** finishReason values that mean "blocked", not "cut off". */
const BLOCKED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'LANGUAGE']);

export async function askGemini(cfg: GeminiConfig, opts: AskOptions): Promise<ProviderReply> {
  const doFetch = opts.fetchImpl ?? fetch;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;

  const call = (withSchema: boolean) =>
    doFetch(url, {
      method: 'POST',
      signal: opts.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.system }] },
        contents: [{ role: 'user', parts: [{ text: opts.user }] }],
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          ...(withSchema ? { responseJsonSchema: OUTPUT_SCHEMA } : {}),
        },
      }),
    });

  let res = await call(true);
  let detail = '';
  if (res.status === 400) {
    detail = await res.text().catch(() => '');
    // A schema the API won't take shouldn't stop recipes: the prompt carries
    // the schema too, and readRecipes copes with loose JSON.
    if (!/api key|api_key/i.test(detail)) {
      console.warn('[generate-recipes] Gemini rejected the schema; retrying without it:', detail.slice(0, 300));
      res = await call(false);
      detail = '';
    }
  }

  if (!res.ok) {
    if (!detail) detail = await res.text().catch(() => '');
    console.error('[generate-recipes] Gemini error', res.status, detail.slice(0, 300));
    if (res.status === 429) throw BUSY;
    if (res.status === 401 || res.status === 403 || res.status === 404 || /api key|api_key/i.test(detail)) throw MISCONFIGURED;
    if (res.status === 503) throw BUSY;
    throw UNAVAILABLE;
  }

  const body: any = await res.json();
  if (body?.promptFeedback?.blockReason) throw REFUSED;
  const cand = body?.candidates?.[0];
  const finish: string | undefined = cand?.finishReason;
  if (finish && BLOCKED.has(finish)) throw REFUSED;
  const parts: any[] = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
  const text = parts.filter(p => typeof p?.text === 'string' && p.thought !== true).map(p => p.text).join('');

  const u = body?.usageMetadata;
  if (u) console.log('[generate-recipes] gemini tokens', { in: u.promptTokenCount, out: u.candidatesTokenCount, thinking: u.thoughtsTokenCount });

  return {
    text,
    doneReason: finish === 'MAX_TOKENS' ? 'length' : 'stop',
    model: typeof body?.modelVersion === 'string' ? body.modelVersion : cfg.model,
  };
}

// ============================================
// OLLAMA (Ollama Cloud or your own server)
// ============================================

export interface OllamaConfig {
  url: string;
  apiKey: string;
  model: string;
  /** Send the schema as `format`. Ollama Cloud doesn't support it. */
  structured: boolean;
}

export async function askOllama(cfg: OllamaConfig, opts: AskOptions): Promise<ProviderReply> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${cfg.url}/api/chat`, {
    method: 'POST',
    signal: opts.signal,
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      stream: false,
      ...(cfg.structured ? { format: OUTPUT_SCHEMA } : {}),
      options: { temperature: 0.6, num_ctx: 8192, num_predict: 6000 },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[generate-recipes] Ollama error', res.status, detail.slice(0, 300));
    if (res.status === 401 || res.status === 403 || res.status === 404) throw MISCONFIGURED;
    if (res.status === 402) {
      console.error('[generate-recipes] Ollama account is out of usage credits');
      throw new ProviderError(503, 'ai_unavailable', 'AI recipes are taking a break right now. Try again later.');
    }
    if (res.status === 429 || res.status === 503) throw BUSY;
    throw UNAVAILABLE;
  }
  const body: any = await res.json();
  return {
    text: typeof body?.message?.content === 'string' ? body.message.content : '',
    doneReason: body?.done_reason,
    model: typeof body?.model === 'string' ? body.model : cfg.model,
  };
}
