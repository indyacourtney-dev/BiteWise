// lib/aiRecipesApi.ts — "Create with AI".
//
// Asks AI (Gemini by default) for new recipes, labels them with the ingredient
// catalog (analyze_ingredients in Supabase),
// turns the answer into Recipe objects (utils/aiRecipes.ts), and sorts them with
// the same safety check every suggestion uses (utils/recipeSafety.ts):
// only 'safe' ones are returned as suggestions; the rest come back with the
// reason they were held back.
//
// Two paths, same result:
//   * server (default; what users get): the generate-recipes Edge Function
//     calls Gemini (providers.ts) and the catalog. Nothing to install on the phone.
//   * direct (developers only, when EXPO_PUBLIC_OLLAMA_URL is set): the app
//     calls an Ollama running on your computer (lib/ollama.ts), then the
//     catalog RPC. Handy for trying prompts without spending cloud credits.
// The prompt and schema are shared: utils/recipeGeneration.ts is a copy of
// the Edge Function's generation.ts.
//
// Generated recipes aren't in the database, so the last ones are kept on
// the phone (AsyncStorage) for the recipe screen, favorites and the week plan.

import AsyncStorage from '@react-native-async-storage/async-storage';

import { configured, supabase } from './supabase';
import { OLLAMA_MODEL, OllamaError, ollamaChat } from './ollama';
import {
  GenerationError, OUTPUT_SCHEMA, RequestError, SYSTEM_PROMPT_WITH_SCHEMA,
  buildUserPrompt, ingredientNames, parseRequest, readRecipes,
} from '../utils/recipeGeneration';
import { normalizeGeneratedRecipe, type WireLabels } from '../utils/aiRecipes';
import { screenRecipesForUser, type RecipeValidation } from '../utils/recipeSafety';
import type { MealType, Recipe, UserPreferences } from '../types';

export interface GenerateOptions {
  ingredients: string[];
  mealType: MealType;
  servings: number;
  count?: number;
  pantryOnly?: boolean;
  note?: string;
}

export interface GenerateResult {
  /** Passed the safety check. */
  recipes: Recipe[];
  /** Written, but not shown as suggestions, with the reason. */
  heldBack: { recipe: Recipe; validation: RecipeValidation }[];
  /** Recipes the AI sent that couldn't be read. */
  dropped: string[];
}

export class AiRecipeError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const TIMEOUT_MS = 180_000;
const VIA_SERVER = !process.env.EXPO_PUBLIC_OLLAMA_URL;

/** true when recipes come from a developer's local Ollama rather than the BiteWise server. */
export const usingLocalAi = () => !VIA_SERVER;

function preferencesForServer(p: UserPreferences) {
  return {
    dietary: p.dietary, avoidAllergens: p.avoidAllergens, customAllergies: p.customAllergies,
    customAvoid: p.customAvoid, favoriteTags: p.favoriteTags, dislikedTags: p.dislikedTags,
    customLoves: p.customLoves, cuisines: p.cuisines, spiceTolerance: p.spiceTolerance,
    maxCookMinutes: p.maxCookMinutes, preferredDifficulty: p.preferredDifficulty,
    allowAlcohol: p.allowAlcohol === true,
  };
}

async function errorFrom(error: any): Promise<AiRecipeError> {
  try {
    const body = await error?.context?.json?.();
    if (body?.error?.message) return new AiRecipeError(body.error.code ?? 'error', body.error.message);
  } catch {}
  const msg = String(error?.message ?? '');
  if (/Failed to send|404|not found/i.test(msg)) {
    console.warn('[aiRecipes] generate-recipes Edge Function not reachable; is it deployed?', msg);
    return new AiRecipeError('not_deployed', 'AI recipes aren’t available right now. Try again later.');
  }
  return new AiRecipeError('network', 'Couldn’t reach BiteWise. Check your connection and try again.');
}

/** Allergen/diet labels from the catalog; 'unavailable' means unverified (held back for anyone with restrictions). */
async function labelFromCatalog(names: string[]): Promise<WireLabels> {
  if (!configured || names.length === 0) return { status: 'unavailable' };
  try {
    const { data, error } = await supabase.rpc('analyze_ingredients', { p_names: names });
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
    return { status: 'unavailable' };
  }
}

/** Direct path: this device asks Ollama, then the catalog. Same response shape as the Edge Function. */
async function generateDirect(opts: GenerateOptions, prefs: UserPreferences): Promise<any> {
  let request;
  try {
    request = parseRequest({ ...opts, preferences: preferencesForServer(prefs) });
  } catch (e) {
    throw new AiRecipeError('bad_request', e instanceof RequestError ? e.message : 'Couldn’t read that request.');
  }
  let recipes: Record<string, unknown>[];
  let model = OLLAMA_MODEL;
  try {
    const reply = await ollamaChat({
      system: SYSTEM_PROMPT_WITH_SCHEMA,
      user: buildUserPrompt(request),
      format: OUTPUT_SCHEMA,
      timeoutMs: TIMEOUT_MS,
    });
    model = reply.model;
    recipes = readRecipes(reply.doneReason, reply.content);
  } catch (e) {
    if (e instanceof OllamaError || e instanceof GenerationError) throw new AiRecipeError(e.code, e.message);
    throw new AiRecipeError('error', 'Something went wrong making recipes.');
  }
  if (recipes.length === 0) {
    throw new AiRecipeError('no_recipes', 'The AI couldn’t write a recipe that fits all your restrictions. Try other ingredients.');
  }
  const labelled = await Promise.all(
    recipes.map(async recipe => ({ recipe, labels: await labelFromCatalog(ingredientNames(recipe)) })),
  );
  return { recipes: labelled, model };
}

/** Server path: the generate-recipes Edge Function. */
async function generateViaServer(opts: GenerateOptions, prefs: UserPreferences): Promise<any> {
  if (!configured) throw new AiRecipeError('not_configured', 'AI recipes aren’t available right now. Try again later.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiRecipeError('timeout', 'That took too long. Try again, or ask for fewer recipes.')), TIMEOUT_MS);
  });
  try {
    const call = supabase.functions.invoke('generate-recipes', {
      method: 'POST',
      body: { ...opts, preferences: preferencesForServer(prefs) },
    });
    const { data, error } = await Promise.race([call, timeout]);
    if (error) throw await errorFrom(error);
    return data;
  } catch (e) {
    throw e instanceof AiRecipeError ? e : await errorFrom(e);
  } finally {
    clearTimeout(timer);
  }
}

/** Ask for new recipes. Throws AiRecipeError with a message fit to show. */
export async function generateRecipes(opts: GenerateOptions, prefs: UserPreferences): Promise<GenerateResult> {
  const data = VIA_SERVER ? await generateViaServer(opts, prefs) : await generateDirect(opts, prefs);

  const items: unknown[] = Array.isArray(data?.recipes) ? data.recipes : [];
  const model = typeof data?.model === 'string' ? data.model : 'unknown';
  const now = Date.now();
  const read: Recipe[] = [];
  const dropped: string[] = [];
  items.forEach((item: any, index) => {
    const r = normalizeGeneratedRecipe(item?.recipe, item?.labels as WireLabels, {
      mealType: opts.mealType, servings: opts.servings, model, now, index,
    });
    if (r.ok) read.push(r.recipe);
    else dropped.push(r.reason);
  });
  if (read.length === 0) {
    throw new AiRecipeError('malformed', 'The AI’s answer couldn’t be read. Please try again.');
  }

  // The safety gate. Anything it can't confirm is held back, never shown as a suggestion.
  const screened = screenRecipesForUser(read, prefs);
  await saveGeneratedRecipes(read);
  return { recipes: screened.safe, heldBack: [...screened.rejected, ...screened.review], dropped };
}

// ============================================
// ON-PHONE STORE
// ============================================

const KEY = 'bitewise:aiRecipes:v1';
const KEEP = 40;
const memory = new Map<string, Recipe>();
let loaded: Promise<void> | null = null;

function load(): Promise<void> {
  if (!loaded) {
    loaded = AsyncStorage.getItem(KEY)
      .then(raw => {
        const list = raw ? JSON.parse(raw) : [];
        if (Array.isArray(list)) {
          for (const r of list) if (r && typeof r.id === 'string' && r.source === 'ai' && !memory.has(r.id)) memory.set(r.id, r);
        }
      })
      .catch(() => {});
  }
  return loaded;
}

async function saveGeneratedRecipes(recipes: Recipe[]): Promise<void> {
  await load();
  for (const r of recipes) {
    memory.delete(r.id);
    memory.set(r.id, r);
  }
  const all = Array.from(memory.values()).slice(-KEEP);
  memory.clear();
  all.forEach(r => memory.set(r.id, r));
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}

export const isGeneratedRecipeId = (id: string) => id.startsWith('ai-');

/** Instant lookup (recipes made or loaded this session). */
export function getGeneratedRecipe(id: string): Recipe | undefined {
  return memory.get(id);
}

/** Lookup that also reads the on-phone store after a restart. */
export async function loadGeneratedRecipe(id: string): Promise<Recipe | undefined> {
  await load();
  return memory.get(id);
}
