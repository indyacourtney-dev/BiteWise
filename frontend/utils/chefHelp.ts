export type ChefTopic = {
  id: string;
  question: string;
  answer: string;
  route?: string;
  action?: string;
  screens?: string[];
};

export type ChefResponse = {
  answer: string;
  options: ChefTopic[];
};

export const CHEF_TOPICS: ChefTopic[] = [
  {
    id: 'plan',
    question: 'How do I plan my week?',
    answer:
      'Open Plan, choose a day and meal slot, then add a recipe. You can also use Fill Empty to get started faster.',
    route: '/plan',
    action: 'Open planner',
    screens: ['plan', 'planWeek'],
  },
  {
    id: 'preset',
    question: 'How do I save or load a preset?',
    answer:
      'In Plan, fill out your week and tap Save Preset. Give it a name. To reuse it, navigate to your target week and tap Load Preset.',
    route: '/plan',
    action: 'Open planner',
    screens: ['plan', 'planWeek'],
  },
  {
    id: 'pantry',
    question: 'How do I use my pantry?',
    answer:
      'Add the ingredients you have to your pantry. BiteWise can use those ingredients to help you find meals you can make.',
    route: '/pantry',
    action: 'Open pantry',
    screens: ['pantry', 'cookWithPantry'],
  },
  {
    id: 'favorites',
    question: 'Where do liked recipes go?',
    answer:
      'Tap the heart on a recipe to add it to your favorites. Tap the heart again to remove it. Find saved recipes in the Saved tab.',
    route: '/favorites',
    action: 'Open saved recipes',
    screens: ['thisorthat', 'recipe', 'favorites'],
  },
  {
    id: 'thisorthat',
    question: 'How does This or That work?',
    answer:
      'Pick the dish you would rather eat each round, or choose Neither. BiteWise learns from your choices and suggests a matching recipe. The heart saves a recipe without choosing it.',
    route: '/thisorthat',
    action: 'Play This or That',
    screens: ['thisorthat'],
  },
  {
    id: 'suggestions',
    question: 'How do I get meal suggestions?',
    answer:
      'Try This or That to discover a meal based on your preferences, or Cook With Pantry to find meals using ingredients you already have.',
    route: '/cookWithPantry',
    action: 'Cook with pantry',
    screens: ['decide', 'cookWithPantry'],
  },
  {
    id: 'grocery',
    question: 'How does the grocery list work?',
    answer:
      'Use the grocery list to track ingredients you need. From recipes and the planner, you can add ingredients missing from your meals.',
    route: '/grocery',
    action: 'Open grocery list',
    screens: ['plan', 'grocery'],
  },
  {
    id: 'preferences',
    question: 'Where do I change my food preferences?',
    answer:
      'Open Preferences to update your dietary restrictions, allergies, and food preferences. Always check recipe ingredients and product labels yourself as well.',
    route: '/settings/preferences',
    action: 'Open preferences',
    screens: ['profile', 'preferences'],
  },
];

// Future AI integration: update this path if the AI PR uses another route.
export const CHEF_AI_ROUTE = '/generateRecipes';

// Accepts Expo Router's sitemap without depending on its internal types.
type ChefRouteNode = {
  href?: unknown;
  children?: ChefRouteNode[];
};

export function findChefAIRoute(
  node: ChefRouteNode | null
): string | null {
  if (!node) return null;

  const href =
    typeof node.href === 'string'
      ? node.href
      : node.href &&
          typeof node.href === 'object' &&
          'pathname' in node.href &&
          typeof node.href.pathname === 'string'
        ? node.href.pathname
        : null;

  // Route groups such as /(tabs) do not change the screen's public path.
  const normalized = href
    ?.replace(/\/\([^/]+\)/g, '')
    .replace(/\/$/, '');

  if (normalized === CHEF_AI_ROUTE) return href;

  for (const child of node.children ?? []) {
    const found = findChefAIRoute(child);
    if (found) return found;
  }

  return null;
}

export function chefTopicsForScreen(
  screen: string,
  aiRoute: string | null = null
): ChefTopic[] {
  const topics = [...CHEF_TOPICS].sort(
    (a, b) =>
      Number(!!b.screens?.includes(screen)) -
      Number(!!a.screens?.includes(screen))
  );

  topics.push({
    id: 'ai',
    question: 'Can you take me to Create with AI?',
    answer: aiRoute
      ? 'Create with AI is available in this build. Open it to enter your ingredients and preferences. Recipe generation happens there; this chef helps you navigate BiteWise.'
      : 'Create with AI is not available in this build yet. Once its screen is added, this shortcut can take you there. You can still find existing recipes using your pantry.',
    route: aiRoute ?? undefined,
    action: aiRoute ? 'Open Create with AI' : undefined,
  });

  return topics;
}

// Match whole words and phrases so "AI" does not match words like "available".
const TOPIC_PATTERNS: Record<string, RegExp> = {
  ai: /\b(ai|artificial intelligence|generate|generated|generator)\b/,
  preset: /\b(preset|presets|loadout|loadouts|template|templates)\b/,
  grocery: /\b(grocery|groceries|shopping|buy|missing)\b/,
  pantry: /\b(pantry|inventory|stock|ingredients)\b/,
  favorites: /\b(favorite|favorites|favourite|favourites|liked|saved|heart|cookbook)\b/,
  thisorthat: /\b(this or that|game|neither|compare)\b/,
  plan: /\b(plan|planner|week|weekly|schedule|calendar)\b/,
  preferences: /\b(preferences|allergy|allergies|allergen|allergens|diet|dietary|vegan|vegetarian|restrictions)\b/,
  suggestions: /\b(suggest|suggestions|recommend|recommendations|hungry|cook|meal|meals|recipe|recipes)\b/,
};

export function answerChefQuestion(
  question: string,
  screen: string,
  aiRoute: string | null
): ChefResponse {
  const text = question
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const topics = chefTopicsForScreen(screen, aiRoute);
  const topic = (id: string) => topics.find(item => item.id === id)!;

  if (!text) {
    return {
      answer: 'Type a question or choose one of the popular questions.',
      options: [],
    };
  }

  // These specific requests take priority over broad words like "meal".
  for (const id of ['ai', 'preset', 'preferences']) {
    if (TOPIC_PATTERNS[id].test(text)) {
      const match = topic(id);
      return { answer: match.answer, options: [match] };
    }
  }

  const matches = [
    'grocery',
    'pantry',
    'favorites',
    'thisorthat',
    'plan',
  ]
    .filter(id => TOPIC_PATTERNS[id].test(text))
    .map(topic);

  if (matches.length > 1) {
    return {
      answer: 'A few features match your question. Which would you like to open?',
      options: matches,
    };
  }

  if (matches.length === 1) {
    return {
      answer: matches[0].answer,
      options: matches,
    };
  }

  if (TOPIC_PATTERNS.suggestions.test(text)) {
    const match = topic('suggestions');
    return { answer: match.answer, options: [match] };
  }

  if (/^(hi|hello|hey|thanks|thank you)$/.test(text)) {
    return {
      answer:
        'Hey! I can help with your pantry, groceries, meal planner, saved recipes, This or That, and finding Create with AI.',
      options: [],
    };
  }

  return {
    answer:
      'I’m a guided BiteWise helper, so I may not understand every question yet. Try asking about your pantry, grocery list, weekly plan, presets, favorites, or AI.',
    options: [],
  };
}
