// Run: npx deno test backend/supabase/functions/generate-recipes/
// Gemini/Ollama calls against a fake fetch: no network, no keys.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { ProviderError, askGemini, askOllama } from './providers.ts';

const cfg = { apiKey: 'k', model: 'gemini-3.5-flash-lite' };
const opts = (fetchImpl: typeof fetch) => ({ system: 'sys', user: 'usr', signal: new AbortController().signal, fetchImpl });
const reply = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const recipesJson = '{"recipes":[{"name":"a"}]}';

Deno.test('gemini: sends key, system prompt, JSON mode and schema; reads text parts', async () => {
  let sent: any;
  let headers: Headers | undefined;
  const fake = (async (url: string, init: RequestInit) => {
    assert(String(url).endsWith('/models/gemini-3.5-flash-lite:generateContent'));
    headers = new Headers(init.headers);
    sent = JSON.parse(String(init.body));
    return reply(200, {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text: recipesJson }] } }],
      modelVersion: 'gemini-3.5-flash-lite-001',
    });
  }) as unknown as typeof fetch;
  const r = await askGemini(cfg, opts(fake));
  assertEquals(headers?.get('x-goog-api-key'), 'k');
  assertEquals(sent.systemInstruction.parts[0].text, 'sys');
  assertEquals(sent.contents[0].parts[0].text, 'usr');
  assertEquals(sent.generationConfig.responseMimeType, 'application/json');
  assert(sent.generationConfig.responseJsonSchema);
  assertEquals(r, { text: recipesJson, doneReason: 'stop', model: 'gemini-3.5-flash-lite-001' });
});

Deno.test('gemini: retries without the schema if the API rejects it', async () => {
  const bodies: any[] = [];
  const fake = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return bodies.length === 1
      ? reply(400, { error: { message: 'Invalid JSON payload: unknown field responseJsonSchema' } })
      : reply(200, { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"recipes":[' }] } }] });
  }) as unknown as typeof fetch;
  const r = await askGemini(cfg, opts(fake));
  assertEquals(bodies.length, 2);
  assertEquals(bodies[1].generationConfig.responseJsonSchema, undefined);
  assertEquals(r.doneReason, 'length');
});

Deno.test('gemini: maps errors to app codes', async () => {
  const code = async (status: number, body: unknown) => {
    const fake = (async () => reply(status, body)) as unknown as typeof fetch;
    try { await askGemini(cfg, opts(fake)); } catch (e) { return e instanceof ProviderError ? e.code : 'other'; }
    return 'none';
  };
  assertEquals(await code(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), 'ai_busy');
  assertEquals(await code(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }), 'not_configured');
  assertEquals(await code(403, {}), 'not_configured');
  assertEquals(await code(500, {}), 'ai_unavailable');
  assertEquals(await code(200, { promptFeedback: { blockReason: 'SAFETY' } }), 'refused');
  assertEquals(await code(200, { candidates: [{ finishReason: 'SAFETY' }] }), 'refused');
});

Deno.test('ollama: bearer key, schema only when structured', async () => {
  let sent: any;
  let auth: string | null = null;
  const fake = (async (_url: string, init: RequestInit) => {
    auth = new Headers(init.headers).get('Authorization');
    sent = JSON.parse(String(init.body));
    return reply(200, { model: 'gpt-oss:20b', done_reason: 'stop', message: { content: recipesJson } });
  }) as unknown as typeof fetch;
  const r = await askOllama({ url: 'https://ollama.com', apiKey: 'k', model: 'gpt-oss:20b', structured: false }, opts(fake));
  assertEquals(auth, 'Bearer k');
  assertEquals(sent.format, undefined);
  assertEquals(r.text, recipesJson);
  await assertRejects(
    () => askOllama({ url: 'x', apiKey: '', model: 'm', structured: true }, opts((async () => reply(402, '')) as unknown as typeof fetch)),
    ProviderError,
  );
});
