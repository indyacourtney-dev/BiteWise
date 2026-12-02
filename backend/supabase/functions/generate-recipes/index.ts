// backend/supabase/functions/generate-recipes/index.ts
//
// Writes new recipes with an Ollama model (Ollama Cloud by default,
// gpt-oss:20b) from what the user has and likes, and labels them with
// allergens and diets from the BiteWise ingredient catalog. The app
// (frontend/lib/aiRecipesApi.ts) turns the answer into Recipe objects and
// runs every one through the safety check (frontend/utils/recipeSafety.ts).
//
// This is the path the app uses by default, so phones need nothing installed.
// (Developers can point the app straight at a local Ollama instead with
// EXPO_PUBLIC_OLLAMA_URL; see backend/README.md "AI recipes".)
//
// Setup, from backend/:
//   npx supabase secrets set OLLAMA_API_KEY=...    # https://ollama.com/settings/keys
//   npx supabase db push                       # analyze_ingredients + rate-limit table
//   npx supabase functions deploy generate-recipes
// Optional secrets: OLLAMA_MODEL (default gpt-oss:20b), OLLAMA_URL (default
//   https://ollama.com; set it to use your own Ollama server instead),
//   OLLAMA_STRUCTURED (true/false: send the JSON schema as `format`;
//   default false for Ollama Cloud, which doesn't support it, true otherwise),
//   BITEWISE_AI_HOURLY_LIMIT (default 20).
//
// Request:  POST { ingredients, mealType, servings, count?, pantryOnly?, note?, preferences }
// Response: 200 { recipes: [{ recipe, labels }], model }
//           4xx/5xx { error: { code, message } }

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import {
  GenerationError, OUTPUT_SCHEMA, RequestError, SYSTEM_PROMPT_WITH_SCHEMA,
  buildUserPrompt, ingredientNames, parseRequest, readRecipes,
} from './generation.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

const MODEL = Deno.env.get('OLLAMA_MODEL') || 'gpt-oss:20b';
const OLLAMA_URL = (Deno.env.get('OLLAMA_URL') || 'https://ollama.com').replace(/\/+$/, '').replace(/\/api$/, '');
const OLLAMA_API_KEY = Deno.env.get('OLLAMA_API_KEY') || '';
const IS_OLLAMA_CLOUD = /^https:\/\/(www\.)?ollama\.com$/i.test(OLLAMA_URL);
const envStructured = Deno.env.get('OLLAMA_STRUCTURED');
const STRUCTURED = envStructured ? envStructured === 'true' : !IS_OLLAMA_CLOUD;
const TIMEOUT_MS = 110_000;
const HOURLY_LIMIT = Number(Deno.env.get('BITEWISE_AI_HOURLY_LIMIT')) || 20;

/** Allergen/diet labels from the catalog, or 'unavailable' if that check failed. */
type Labels =
  | { status: 'checked'; allKnown: boolean; allergens: string[]; mayContain: string[]; dietary: string[]; unmatched: string[] }
  | { status: 'unavailable' };

async function labelFromCatalog(admin: SupabaseClient, names: string[]): Promise<Labels> {
  if (names.length === 0) return { status: 'unavailable' };
  try {
    const { data, error } = await admin.rpc('analyze_ingredients', { p_names: names });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) return { status: 'unavailable' };
    return {
      status: 'checked',
      allKnown: row.all_known === true,
      allergens: row.allergens ?? [],
      mayContain: row.may_contain ?? [],
      dietary: row.dietary ?? [],
      unmatched: row.unmatched ?? [],
    };
  } catch {
    // The app treats 'unavailable' as unverified: never shown to anyone with restrictions.
    return { status: 'unavailable' };
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'bad_request', 'Use POST');

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return fail(500, 'not_configured', 'Server is missing its Supabase settings');
  if (IS_OLLAMA_CLOUD && !OLLAMA_API_KEY) return fail(503, 'not_configured', 'AI recipes aren’t set up on this server yet');

  // ---- who's asking ----
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return fail(401, 'not_signed_in', 'Sign in to create recipes with AI');
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (!user) return fail(401, 'not_signed_in', 'Sign in to create recipes with AI');

  // ---- what they asked for ----
  let request;
  try {
    request = parseRequest(await req.json());
  } catch (e) {
    return fail(400, 'bad_request', e instanceof RequestError ? e.message : 'Send a JSON body');
  }

  // ---- hourly limit (keeps one user from hogging the model) ----
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from('ai_generation_requests')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .gte('created_at', since);
  if ((count ?? 0) >= HOURLY_LIMIT) {
    return fail(429, 'rate_limited', 'You’ve made a lot of recipes this hour. Try again a little later.');
  }
  const { data: logRow } = await admin.from('ai_generation_requests').insert({ user_id: user.id }).select('id').single();
  const markLog = (ok: boolean) =>
    logRow ? admin.from('ai_generation_requests').update({ ok }).eq('id', logRow.id).then(() => {}, () => {}) : Promise.resolve();

  // ---- ask Ollama ----
  let recipes: Record<string, unknown>[];
  let servedBy = MODEL;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      signal: abort.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(OLLAMA_API_KEY ? { Authorization: `Bearer ${OLLAMA_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        // Ollama Cloud ignores a schema here; the prompt carries it too, and readRecipes copes with chatter.
        ...(STRUCTURED ? { format: OUTPUT_SCHEMA } : {}),
        options: { temperature: 0.6, num_ctx: 8192, num_predict: 6000 },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT_WITH_SCHEMA },
          { role: 'user', content: buildUserPrompt(request) },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('[generate-recipes] Ollama error', res.status, detail.slice(0, 300));
      await markLog(false);
      if (res.status === 401 || res.status === 403) {
        return fail(503, 'not_configured', 'AI recipes aren’t set up correctly on this server');
      }
      if (res.status === 402) {
        console.error('[generate-recipes] Ollama account is out of usage credits');
        return fail(503, 'ai_unavailable', 'AI recipes are taking a break right now. Try again later.');
      }
      if (res.status === 404) {
        return fail(503, 'not_configured', `The AI model "${MODEL}" isn’t installed on the Ollama server`);
      }
      if (res.status === 429 || res.status === 503) {
        return fail(503, 'ai_busy', 'The AI is busy right now. Try again in a minute.');
      }
      return fail(502, 'ai_unavailable', 'The AI couldn’t make recipes right now. Try again.');
    }
    const body = await res.json();
    servedBy = typeof body?.model === 'string' ? body.model : MODEL;
    recipes = readRecipes(body?.done_reason, body?.message?.content ?? '');
  } catch (e) {
    await markLog(false);
    if (e instanceof GenerationError) return fail(502, e.code, e.message);
    if (e instanceof DOMException && e.name === 'AbortError') {
      return fail(504, 'ai_timeout', 'The AI took too long. Try asking for fewer recipes.');
    }
    if (e instanceof TypeError) {
      console.error('[generate-recipes] could not reach Ollama', e.message);
      return fail(502, 'ai_unavailable', 'Couldn’t reach the AI. Try again.');
    }
    console.error('[generate-recipes] unexpected error', e);
    return fail(500, 'server_error', 'Something went wrong making recipes');
  } finally {
    clearTimeout(timer);
  }

  if (recipes.length === 0) {
    await markLog(false);
    return fail(422, 'no_recipes', 'The AI couldn’t write a recipe that fits all your restrictions. Try other ingredients.');
  }

  // ---- labels from the catalog (the AI's own claims stay as claims) ----
  const labelled = await Promise.all(
    recipes.map(async recipe => ({ recipe, labels: await labelFromCatalog(admin, ingredientNames(recipe)) })),
  );
  await markLog(true);
  return json({ recipes: labelled, model: servedBy });
});
