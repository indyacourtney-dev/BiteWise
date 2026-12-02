// lib/ollama.ts — talk to a LOCAL Ollama server from the app (developers only).
//
// Users never need this: the app normally goes through the generate-recipes
// Edge Function, which uses Ollama Cloud. Set EXPO_PUBLIC_OLLAMA_URL in
// frontend/.env to try prompts against Ollama on your own computer instead:
//
//   ollama pull llama3.2
//   OLLAMA_HOST=0.0.0.0 ollama serve     # so a phone on the same Wi-Fi can reach it
//   EXPO_PUBLIC_OLLAMA_URL=http://<your computer's IP>:11434
//
// Pick a model with EXPO_PUBLIC_OLLAMA_MODEL (default llama3.2).

import { Platform } from 'react-native';

export const OLLAMA_MODEL = process.env.EXPO_PUBLIC_OLLAMA_MODEL || 'llama3.2';
const OLLAMA_PORT = 11434;

const trimUrl = (u: string) => u.trim().replace(/\/+$/, '').replace(/\/api$/, '');

/** The local Ollama base URL (from EXPO_PUBLIC_OLLAMA_URL). */
export function ollamaBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_OLLAMA_URL;
  if (fromEnv) {
    const url = trimUrl(fromEnv);
    // "localhost" on an Android emulator is the emulator itself; the computer is 10.0.2.2.
    return Platform.OS === 'android' ? url.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/, '//10.0.2.2') : url;
  }
  return `http://localhost:${OLLAMA_PORT}`;
}

export class OllamaError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface OllamaChatOptions {
  system: string;
  user: string;
  /** JSON schema the reply must follow (Ollama structured outputs). */
  format?: object;
  timeoutMs?: number;
}

export interface OllamaChatResult {
  content: string;
  doneReason: string | undefined;
  model: string;
}

/** One non-streaming /api/chat call. Throws OllamaError with a message fit to show. */
export async function ollamaChat(opts: OllamaChatOptions): Promise<OllamaChatResult> {
  const base = ollamaBaseUrl();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? 180_000);
  let res: Response;
  try {
    res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      signal: abort.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        format: opts.format ?? 'json',
        options: { temperature: 0.6, num_ctx: 8192, num_predict: 6000 },
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ],
      }),
    });
  } catch (e: any) {
    clearTimeout(timer);
    if (e?.name === 'AbortError') {
      throw new OllamaError('timeout', 'The AI took too long. Try asking for fewer recipes, or a smaller model.');
    }
    throw new OllamaError(
      'ollama_unreachable',
      `Couldn’t reach Ollama at ${base}. Make sure Ollama is running on your computer` +
        (Platform.OS === 'web' ? '.' : ' and listening on the network (OLLAMA_HOST=0.0.0.0 ollama serve).'),
    );
  }

  try {
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(detail)) {
        throw new OllamaError('model_missing', `The model “${OLLAMA_MODEL}” isn’t installed. Run: ollama pull ${OLLAMA_MODEL}`);
      }
      throw new OllamaError('ai_unavailable', 'The AI couldn’t make recipes right now. Try again.');
    }
    const body: any = await res.json();
    return {
      content: typeof body?.message?.content === 'string' ? body.message.content : '',
      doneReason: body?.done_reason,
      model: typeof body?.model === 'string' ? body.model : OLLAMA_MODEL,
    };
  } catch (e: any) {
    if (e instanceof OllamaError) throw e;
    if (e?.name === 'AbortError') {
      throw new OllamaError('timeout', 'The AI took too long. Try asking for fewer recipes, or a smaller model.');
    }
    throw new OllamaError('malformed', 'The AI’s answer couldn’t be read. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}
