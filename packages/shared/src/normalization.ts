import {
  ALLERGEN_ALIASES,
  CITY_ALIASES,
  CITY_DEFAULT_COORDS,
  SUPPORTED_CITIES,
  type CityDefaultCoords,
  type SupportedCity,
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

export function getCityDefaults(city: string): CityDefaultCoords | null {
  const normalized = normalizeCity(city);
  if (!normalized) return null;
  return CITY_DEFAULT_COORDS[normalized];
}

export function normalizeAllergen(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (ALLERGEN_ALIASES[cleaned]) {
    return ALLERGEN_ALIASES[cleaned];
  }
  const underscored = cleaned.replace(/[\s-]+/g, '_');
  if (ALLERGEN_ALIASES[underscored]) {
    return ALLERGEN_ALIASES[underscored];
  }
  if (cleaned.endsWith('s') && cleaned.length > 3) {
    const singular = cleaned.slice(0, -1);
    if (ALLERGEN_ALIASES[singular]) {
      return ALLERGEN_ALIASES[singular];
    }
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
