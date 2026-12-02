// The app (direct-to-Ollama) and the generate-recipes Edge Function must use
// the same prompt, schema and parser. They're two copies of one file.
import fs from 'fs';
import path from 'path';

import { GenerationError, OUTPUT_SCHEMA, buildUserPrompt, parseRequest, readRecipes } from '../utils/recipeGeneration';

test('utils/recipeGeneration.ts matches the Edge Function copy', () => {
  const app = fs.readFileSync(path.join(__dirname, '../utils/recipeGeneration.ts'), 'utf8');
  const server = fs.readFileSync(
    path.join(__dirname, '../../backend/supabase/functions/generate-recipes/generation.ts'), 'utf8');
  expect(app).toBe(server);
});

test('readRecipes reads Ollama replies, including messy ones from small models', () => {
  expect(readRecipes('stop', '{"recipes":[{"name":"a"}]}').map(r => r.name)).toEqual(['a']);
  expect(readRecipes('stop', '```json\n{"recipes":[{"name":"b"}]}\n```').map(r => r.name)).toEqual(['b']);
  expect(readRecipes('stop', 'Here: [{"name":"c"}]').map(r => r.name)).toEqual(['c']);
  expect(() => readRecipes('length', '{"recipes":[')).toThrow(GenerationError);
  expect(() => readRecipes('stop', 'no json here')).toThrow(GenerationError);
});

test('the prompt carries allergies as restrictions', () => {
  const p = buildUserPrompt(parseRequest({
    mealType: 'dinner', servings: 2, count: 1, ingredients: ['rice'],
    preferences: { avoidAllergens: ['peanuts'], dietary: ['vegan'] },
  }));
  expect(p).toContain('Allergies: peanuts');
  expect(p).toContain('Diet rules: vegan');
  expect(OUTPUT_SCHEMA.required).toEqual(['recipes']);
});
