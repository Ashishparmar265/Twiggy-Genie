import type { DishDietType, UserDiet } from './constants';
import { normalizeAllergens, normalizeCity } from './normalization';

export type GuardrailErrorCode =
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION'
  | 'RESTAURANT_CLOSED'
  | 'RESTAURANT_NOT_FOUND'
  | 'DISH_UNAVAILABLE'
  | 'CITY_MISMATCH'
  | 'CART_RESTAURANT_CONFLICT'
  | 'CART_EMPTY'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CART_MODIFIED'
  | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'BUDGET_CONFIRMATION_REQUIRED'
  | 'ORDER_NOT_FOUND'
  | 'ORDER_NOT_CANCELLABLE';

export interface GuardrailViolation {
  code: GuardrailErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export class GuardrailError extends Error {
  public readonly code: GuardrailErrorCode;
  public readonly details?: Record<string, unknown>;
  public readonly statusCode: number;

  constructor(
    code: GuardrailErrorCode,
    message: string,
    details?: Record<string, unknown>,
    statusCode = 400,
  ) {
    super(message);
    this.name = 'GuardrailError';
    this.code = code;
    this.details = details;
    this.statusCode = statusCode;
  }
}

export function isDishDietCompatible(
  userDiet: UserDiet,
  dishDietType: DishDietType,
  isJain: boolean,
): boolean {
  switch (userDiet) {
    case 'jain':
      return dishDietType === 'veg' && isJain === true;
    case 'veg':
      return dishDietType === 'veg';
    case 'eggetarian':
      return dishDietType === 'veg' || dishDietType === 'egg';
    case 'nonveg':
      return (
        dishDietType === 'veg' ||
        dishDietType === 'egg' ||
        dishDietType === 'nonveg'
      );
  }
}

export function findConflictingAllergens(
  userAllergens: readonly string[],
  dishAllergens: readonly string[],
): string[] {
  const userSet = new Set(normalizeAllergens(userAllergens));
  if (userSet.size === 0) return [];
  const dishNormalized = normalizeAllergens(dishAllergens);
  return dishNormalized.filter((a) => userSet.has(a));
}

export interface UserGuardrailProfile {
  city: string;
  diet: UserDiet;
  allergens: readonly string[];
}

export interface DishGuardrailSubject {
  id: string;
  name: string;
  dietType: DishDietType;
  isJain: boolean;
  allergens: readonly string[];
  isAvailable: boolean;
}

export interface RestaurantGuardrailSubject {
  id: string;
  name: string;
  city: string;
  isOpen: boolean;
}

export interface DishSafetyResult {
  safe: boolean;
  violations: GuardrailViolation[];
  conflictingAllergens: string[];
}

export function evaluateDishSafety(
  user: UserGuardrailProfile,
  dish: DishGuardrailSubject,
  restaurant: RestaurantGuardrailSubject,
): DishSafetyResult {
  const violations: GuardrailViolation[] = [];

  const userCity = normalizeCity(user.city) ?? user.city.trim().toLowerCase();
  const restCity =
    normalizeCity(restaurant.city) ?? restaurant.city.trim().toLowerCase();
  if (userCity !== restCity) {
    violations.push({
      code: 'CITY_MISMATCH',
      message: `Restaurant "${restaurant.name}" is in ${restaurant.city}, which does not match user's city (${user.city}).`,
      details: { userCity: user.city, restaurantCity: restaurant.city },
    });
  }

  if (!restaurant.isOpen) {
    violations.push({
      code: 'RESTAURANT_CLOSED',
      message: `Restaurant "${restaurant.name}" is currently closed and cannot accept orders.`,
      details: { restaurantId: restaurant.id },
    });
  }

  if (!dish.isAvailable) {
    violations.push({
      code: 'DISH_UNAVAILABLE',
      message: `Dish "${dish.name}" (${dish.id}) is currently unavailable.`,
      details: { dishId: dish.id },
    });
  }

  if (!isDishDietCompatible(user.diet, dish.dietType, dish.isJain)) {
    violations.push({
      code: 'DIET_VIOLATION',
      message: `Dish "${dish.name}" (${dish.dietType}${dish.isJain ? ', jain' : ', non-jain'}) is incompatible with user diet "${user.diet}".`,
      details: {
        dishId: dish.id,
        userDiet: user.diet,
        dishDietType: dish.dietType,
        isJain: dish.isJain,
      },
    });
  }

  const conflictingAllergens = findConflictingAllergens(
    user.allergens,
    dish.allergens,
  );
  if (conflictingAllergens.length > 0) {
    violations.push({
      code: 'ALLERGEN_VIOLATION',
      message: `Dish "${dish.name}" contains conflicting allergen(s): ${conflictingAllergens.join(', ')}.`,
      details: {
        dishId: dish.id,
        conflictingAllergens,
      },
    });
  }

  return {
    safe: violations.length === 0,
    violations,
    conflictingAllergens,
  };
}

/**
 * Throws the highest-priority deterministic GuardrailError for mutations.
 */
export function assertDishSafeForUser(
  user: UserGuardrailProfile,
  dish: DishGuardrailSubject,
  restaurant: RestaurantGuardrailSubject,
): void {
  const result = evaluateDishSafety(user, dish, restaurant);
  if (!result.safe) {
    const priorityOrder: GuardrailErrorCode[] = [
      'CITY_MISMATCH',
      'RESTAURANT_CLOSED',
      'DISH_UNAVAILABLE',
      'ALLERGEN_VIOLATION',
      'DIET_VIOLATION',
    ];
    for (const code of priorityOrder) {
      const match = result.violations.find((v) => v.code === code);
      if (match) {
        throw new GuardrailError(match.code, match.message, match.details, 422);
      }
    }
    const first = result.violations[0];
    throw new GuardrailError(first.code, first.message, first.details, 422);
  }
}
