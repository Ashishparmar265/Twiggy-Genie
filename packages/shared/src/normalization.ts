import {
  ALLERGEN_ALIASES,
  CITY_ALIASES,
  CITY_DEFAULT_COORDS,
  CUISINE_SYNONYMS,
  DIET_ALIASES,
  SUPPORTED_CITIES,
  type CityDefaultCoords,
  type SupportedCity,
  type UserDiet,
} from './constants';

export function normalizeCity(input: string): SupportedCity | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const exact = SUPPORTED_CITIES.find(
    (c) => c.toLowerCase() === trimmed.toLowerCase(),
  );
  if (exact) return exact;

  return CITY_ALIASES[trimmed.toLowerCase()] ?? null;
}

/** Maps "Veg", "vegetarian", "non-veg", "egg"… to a UserDiet; null if unknown. */
export function normalizeDiet(input: string): UserDiet | null {
  const key = input.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return DIET_ALIASES[key] ?? null;
}

export function getCityDefaults(city: string): CityDefaultCoords | null {
  const normalized = normalizeCity(city);
  if (!normalized) return null;
  return CITY_DEFAULT_COORDS[normalized];
}

export function normalizeAllergen(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';

  if (ALLERGEN_ALIASES[cleaned]) {
    return ALLERGEN_ALIASES[cleaned];
  }
  const underscored = cleaned.replace(/\s+/g, '_');
  if (ALLERGEN_ALIASES[underscored]) {
    return ALLERGEN_ALIASES[underscored];
  }

  // Generic singularization fallback for novel allergens beyond the core 7
  if (cleaned.endsWith('ies') && cleaned.length > 4) {
    return `${cleaned.slice(0, -3)}y`.replace(/\s+/g, '_');
  }
  if (cleaned.endsWith('es') && cleaned.length > 4 && !cleaned.endsWith('ses')) {
    const base = cleaned.slice(0, -2);
    if (ALLERGEN_ALIASES[base]) return ALLERGEN_ALIASES[base];
  }
  if (cleaned.endsWith('s') && cleaned.length > 3 && !cleaned.endsWith('ss')) {
    const singular = cleaned.slice(0, -1);
    if (ALLERGEN_ALIASES[singular]) return ALLERGEN_ALIASES[singular];
    return singular.replace(/\s+/g, '_');
  }

  return underscored;
}

export function normalizeAllergens(inputs: readonly string[]): string[] {
  const set = new Set<string>();
  for (const item of inputs) {
    const normalized = normalizeAllergen(item);
    if (normalized) {
      set.add(normalized);
    }
  }
  return [...set];
}

export type SpiceInput = number | 'none' | 'mild' | 'medium' | 'hot' | 'spicy';

export interface SpiceRange {
  min: number;
  max: number;
}

export function normalizeSpiceFilter(
  spice: SpiceInput | undefined,
): SpiceRange | null {
  if (spice === undefined) return null;
  if (typeof spice === 'number') {
    const clamped = Math.max(0, Math.min(5, Math.round(spice)));
    if (clamped === 0) return { min: 0, max: 0 };
    if (clamped <= 2) return { min: 0, max: clamped };
    if (clamped === 3) return { min: 2, max: 4 };
    return { min: clamped, max: 5 };
  }

  switch (spice) {
    case 'none':
      return { min: 0, max: 0 };
    case 'mild':
      return { min: 0, max: 2 };
    case 'medium':
      return { min: 2, max: 3 };
    case 'hot':
    case 'spicy':
      return { min: 3, max: 5 };
  }
}

const STOPWORDS = new Set([
  'food',
  'meal',
  'lunch',
  'dinner',
  'breakfast',
  'snack',
  'dish',
  'dishes',
  'item',
  'items',
  'order',
  'something',
  'heavy',
  'nice',
  'good',
  'best',
  'jain',
  'veg',
  'vegetarian',
  'nonveg',
  'eggetarian',
  'free',
  'without',
  'under',
  'below',
  'minutes',
  'mins',
  // Hinglish conversational stopwords
  'kuch',
  'koi',
  'dikhao',
  'dikha',
  'batao',
  'bata',
  'bhej',
  'bhejo',
  'lao',
  'laao',
  'karo',
  'kardo',
  'chahiye',
  'mangwa',
  'mangwao',
  'mangwana',
  'khana',
  'khane',
  'khau',
  'khaunga',
  'khaungi',
  'wala',
  'wali',
  'wale',
  'mein',
  'me',
  'aur',
  'ek',
  'do',
  'teen',
  'thoda',
  'zyada',
  'kam',
  'bina',
  'bhai',
  'bhaiya',
  'yaar',
  'dost',
  'aaj',
  'abhi',
  'jaldi',
  'sasta',
  'saste',
  'accha',
  'achha',
  'badiya',
  'badhiya',
  'please',
  'pls',
  'rupaye',
  'rupees',
  'rs',
  'ke',
  'ka',
  'ki',
  'se',
  'andar',
  'tak',
  'within',
  'barish',
  'mausam',
  'garam',
  'thanda',
  'nashta',
  'plate',
  'plates',
  'add',
  'remove',
  'hata',
  'dalna',
  'jagah',
  'uski',
  'sirf',
  'only',
  'nahi',
  'nhi',
  'mat',
  'char',
  'paanch',
]);

const SPICE_ADJECTIVES: Record<string, SpiceInput> = {
  spicy: 'spicy',
  hot: 'hot',
  fiery: 'hot',
  mild: 'mild',
  light: 'mild',
  gentle: 'mild',
  medium: 'medium',
  // Hinglish spice adjectives
  teekha: 'spicy',
  tikha: 'spicy',
  teekhi: 'spicy',
  tikhi: 'spicy',
  chatpata: 'spicy',
  chatpati: 'spicy',
  masaledar: 'spicy',
  karara: 'spicy',
  mirchi: 'spicy',
  jhatka: 'hot',
  halka: 'mild',
  halki: 'mild',
  pheeka: 'mild',
  pheeki: 'mild',
  fika: 'mild',
  fiki: 'mild',
};

const HINGLISH_TERM_MAP: Record<string, string> = {
  murga: 'chicken',
  murgh: 'chicken',
  kukkad: 'chicken',
  chiken: 'chicken',
  panir: 'paneer',
  biriyani: 'biryani',
  dosaa: 'dosa',
  paav: 'pav',
  daal: 'dal',
  makhni: 'makhani',
  anda: 'egg',
  ande: 'egg',
  jhinga: 'prawn',
  jheenga: 'prawn',
  machli: 'fish',
  macchi: 'fish',
  chawal: 'rice',
  chole: 'chole',
  roti: 'paratha',
  mithai: 'desserts',
  meetha: 'desserts',
  meethai: 'desserts',
};

export const BREAKFAST_DISH_KEYWORDS = [
  'dosa',
  'idli',
  'upma',
  'vada',
  'paratha',
  'sprouts',
] as const;

export interface ExtractedQueryIntent {
  queryTerms: string[];
  excludedTerms?: string[];
  rawPhrase: string;
  inferredSpice?: SpiceInput;
  inferredCuisine?: string;
  inferredMealSlot?: 'breakfast';
}

const SPICE_STRICTNESS_PRIORITY: Record<'none' | 'mild' | 'medium' | 'spicy' | 'hot', number> = {
  none: 5,
  mild: 4,
  medium: 3,
  spicy: 2,
  hot: 1,
};

function pickStricterSpice(
  current: SpiceInput | undefined,
  candidate: SpiceInput,
): SpiceInput {
  if (current === undefined) return candidate;
  if (typeof current === 'number' || typeof candidate === 'number') {
    return current;
  }
  return SPICE_STRICTNESS_PRIORITY[candidate] >
    SPICE_STRICTNESS_PRIORITY[current]
    ? candidate
    : current;
}

export function extractQueryIntent(query?: string): ExtractedQueryIntent {
  if (!query) {
    return { queryTerms: [], rawPhrase: '' };
  }

  let working = query.trim().toLowerCase();
  let inferredSpice: SpiceInput | undefined;
  let inferredCuisine: string | undefined;
  let inferredMealSlot: 'breakfast' | undefined;
  const excludedTerms: string[] = [];

  // Detect multi-word Hinglish/English no-spice phrases before tokenizing individual words
  if (
    /\b(?:bina\s+mirchi|no\s+spice|without\s+spice|zero\s+spice|non[\s-]?spicy)\b/i.test(
      working,
    )
  ) {
    inferredSpice = 'none';
    working = working.replace(
      /\b(?:bina\s+mirchi|no\s+spice|without\s+spice|zero\s+spice|non[\s-]?spicy)\b/gi,
      ' ',
    );
  }

  // Handle Hinglish/English negations: "paneer nahi chahiye", "no paneer", "without paneer"
  working = working.replace(
    /\b([a-z0-9]+)\s+(?:nahi|nhi|mat)\s*(?:chahiye|chahie|lena|khana|do|karo)?\b/gi,
    (_m, item: string) => {
      const mapped = HINGLISH_TERM_MAP[item] ?? item;
      if (!STOPWORDS.has(mapped)) excludedTerms.push(mapped);
      return ' ';
    },
  );
  working = working.replace(
    /\b(?:no|not|without|bina)\s+([a-z0-9]+)\b/gi,
    (_m, item: string) => {
      const mapped = HINGLISH_TERM_MAP[item] ?? item;
      if (!STOPWORDS.has(mapped)) excludedTerms.push(mapped);
      return ' ';
    },
  );

  if (/\b(?:subah|nashta|breakfast)\b/i.test(working)) {
    inferredMealSlot = 'breakfast';
    working = working.replace(/\b(?:subah|nashta|breakfast)\b/gi, ' ');
  }

  // Strip Hinglish "daal do / daal de" add-verb phrase without losing noun "daal" (lentils)
  working = working.replace(/\bdaal\s+(?:do|de|dena|dijiye|karo)\b/gi, ' ');

  const trimmedLower = working.trim();
  const tokens = trimmedLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const remainingTerms: string[] = [];

  if (CUISINE_SYNONYMS[trimmedLower]) {
    inferredCuisine = CUISINE_SYNONYMS[trimmedLower];
  }

  for (const rawToken of tokens) {
    const token = HINGLISH_TERM_MAP[rawToken] ?? rawToken;

    if (SPICE_ADJECTIVES[rawToken] || SPICE_ADJECTIVES[token]) {
      const candidate = SPICE_ADJECTIVES[rawToken] ?? SPICE_ADJECTIVES[token]!;
      inferredSpice = pickStricterSpice(inferredSpice, candidate);
      continue;
    }
    if (CUISINE_SYNONYMS[rawToken] && !inferredCuisine) {
      inferredCuisine = CUISINE_SYNONYMS[rawToken];
    } else if (CUISINE_SYNONYMS[token] && !inferredCuisine) {
      inferredCuisine = CUISINE_SYNONYMS[token];
    }
    if (
      token === 'dessert' ||
      token === 'desserts' ||
      token === 'sweet' ||
      token === 'sweets'
    ) {
      continue;
    }
    if (!STOPWORDS.has(rawToken) && !STOPWORDS.has(token)) {
      remainingTerms.push(token);
    }
  }

  return {
    queryTerms: remainingTerms,
    ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
    rawPhrase: remainingTerms.join(' '),
    inferredSpice,
    inferredCuisine,
    ...(inferredMealSlot ? { inferredMealSlot } : {}),
  };
}

const HINGLISH_DETECT_REGEX =
  /\b(?:kuch|koi|dikhao|dikha|batao|bhej|bhejo|lao|laao|karo|kardo|chahiye|mangwa|mangwao|khana|khane|khau|khaunga|khaungi|wala|wali|wale|mein|haan|nahi|kya|teekha|tikha|chatpata|masaledar|meetha|mithai|nashta|subah|barish|mausam|thanda|halka|bina|mirchi|hata|sasta|accha|achha|badiya|badhiya|jaldi|bhai|bhaiya|yaar|rupaye|andar|lagao|laga|theek|hai|se|ka|ki|ke|ko|aur|ek|teen)\b/i;

// "do", "plate" and "garam" are also English words, so they only count in a Hindi phrase:
// "do masala dosa", "2 plate idli", "garam garam samosa".
const HINGLISH_AMBIGUOUS_REGEX =
  /\bdo\s+(?:plate|cutting|chai|dosa|masala|samosa|idli|vada|paneer|biryani|roti|naan|paratha|lassi|coffee|thali|pav)\b|\b(?:\d+|ek|teen|char)\s+plate\b|\bgaram\s+garam\b/i;

export function detectUserLanguageRegister(text: string): 'hinglish' | 'en' {
  if (!text) return 'en';
  if (
    /[\u0900-\u097F]/.test(text) ||
    HINGLISH_DETECT_REGEX.test(text) ||
    HINGLISH_AMBIGUOUS_REGEX.test(text)
  ) {
    return 'hinglish';
  }
  return 'en';
}

/**
 * Canonicalizes catalog ids ("r001", " D0001 ") to the dataset's upper-case form.
 */
export function normalizeCatalogId(id: string): string {
  return id.trim().toUpperCase();
}

/**
 * Dish name without its variant suffix, lower-cased: "Masala Dosa (Large)" -> "masala dosa".
 * The catalog lists sizes and combos as separate dishes, so this groups them.
 */
export function dishBaseName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
}
