import { prisma, type User } from '@twiggy/db';
import {
  allergensFromExcludedTerms,
  applySessionConstraints,
  BREAKFAST_DISH_KEYWORDS,
  calculateEtaMins,
  calculatePricing,
  estimateQuantityTotal,
  evaluateDishSafety,
  extractQueryIntent,
  GuardrailError,
  normalizeCatalogId,
  normalizeCity,
  normalizeSpiceFilter,
  sanitizeUntrustedText,
  type SpiceInput,
} from '@twiggy/shared';

function formatDishDto(
  dish: {
    id: string;
    name: string;
    price: number;
    dietType: string;
    isJain: boolean;
    spiceLevel: number;
    allergens: string[];
    prepTimeMins: number;
    rating: number;
  },
  etaMins: number,
) {
  return {
    id: dish.id,
    name: sanitizeUntrustedText(dish.name),
    price: dish.price,
    diet_type: dish.dietType,
    is_jain: dish.isJain,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    prep_time_mins: dish.prepTimeMins,
    eta_mins: etaMins,
    rating: dish.rating,
  };
}

export interface SearchCandidateDish {
  id: string;
  name: string;
  price: number;
  dietType: 'veg' | 'egg' | 'nonveg';
  isJain: boolean;
  spiceLevel: number;
  allergens: string[];
  prepTimeMins: number;
  rating: number;
  isAvailable: boolean;
}

export interface SearchCandidateRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  lat: number;
  lng: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  sanitizedDescription: string;
  dishes: SearchCandidateDish[];
}

export interface SearchCandidateFilters {
  query?: string;
  cuisine?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_mins?: number;
  spice_level?: SpiceInput;
  quantity?: number;
  diet?: string;
  allergens?: string[];
}

export type EvaluatedRestaurantCandidate =
  | {
      kind: 'primary';
      score: number;
      payload: {
        id: string;
        name: string;
        city: string;
        cuisine: string;
        rating: number;
        price_band: number;
        open_hours: string;
        is_open: boolean;
        eta_mins: number;
        min_eta_mins: number;
        max_eta_mins: number;
        description: string;
        safe_dish_count: number;
        matching_dishes: ReturnType<typeof formatDishDto>[];
      };
    }
  | {
      kind: 'partial';
      payload: {
        id: string;
        name: string;
        cuisine: string;
        eta_mins: number;
        match_type: 'partial';
        matching_dishes: ReturnType<typeof formatDishDto>[];
      };
    }
  | { kind: 'none' };

export function evaluateRestaurantCandidate(
  user: Pick<User, 'city' | 'diet' | 'allergens' | 'lat' | 'lng'>,
  restaurant: SearchCandidateRestaurant,
  input: SearchCandidateFilters,
): EvaluatedRestaurantCandidate {
  const userCity = normalizeCity(user.city) ?? user.city;
  const restCity = normalizeCity(restaurant.city) ?? restaurant.city;
  if (!restaurant.isOpen || userCity !== restCity) {
    return { kind: 'none' };
  }
  if (input.min_rating !== undefined && restaurant.rating < input.min_rating) {
    return { kind: 'none' };
  }

  const rawQueryLower = input.query?.trim().toLowerCase() ?? '';
  const intent = extractQueryIntent(input.query);
  const queryTerms = intent.queryTerms.filter((t) => !/^\d{3,}$/.test(t));
  const rawPhrase = queryTerms.join(' ');
  const spiceRange = normalizeSpiceFilter(
    input.spice_level ?? intent.inferredSpice,
  );
  const explicitCuisineLower = input.cuisine?.trim().toLowerCase() ?? '';
  const inferredCuisineLower =
    !explicitCuisineLower && intent.inferredCuisine
      ? intent.inferredCuisine.toLowerCase()
      : '';

  const restCuisineLower = restaurant.cuisine.toLowerCase();
  if (
    explicitCuisineLower &&
    !restCuisineLower.includes(explicitCuisineLower)
  ) {
    return { kind: 'none' };
  }

  const safeDishesWithEta = restaurant.dishes
    .filter((d) => {
      if (!d.isAvailable) return false;
      if (intent.excludedTerms && intent.excludedTerms.length > 0) {
        const dLower = d.name.toLowerCase();
        if (intent.excludedTerms.some((ex) => dLower.includes(ex))) {
          return false;
        }
      }
      if (input.max_price !== undefined && d.price > input.max_price) {
        return false;
      }
      if (
        spiceRange &&
        (d.spiceLevel < spiceRange.min || d.spiceLevel > spiceRange.max)
      ) {
        return false;
      }
      return evaluateDishSafety(user, d, restaurant).safe;
    })
    .sort((a, b) => b.rating - a.rating || a.price - b.price)
    .map((dish) => ({
      dish,
      etaMins: calculateEtaMins(
        dish.prepTimeMins,
        user.lat,
        user.lng,
        restaurant.lat,
        restaurant.lng,
      ),
    }))
    .filter((entry) =>
      input.max_eta_mins !== undefined
        ? entry.etaMins <= input.max_eta_mins
        : true,
    );

  if (safeDishesWithEta.length === 0) {
    return { kind: 'none' };
  }

  const restText = `${restaurant.id} ${restaurant.name} ${restaurant.cuisine}`.toLowerCase();
  const restMatchesInferredCuisine =
    inferredCuisineLower.length > 0 &&
    restCuisineLower.includes(inferredCuisineLower);

  const exactRestPhrase =
    rawQueryLower.length > 0 && restText.includes(rawQueryLower);
  const strictRestMatch =
    queryTerms.length === 0
      ? inferredCuisineLower
        ? restMatchesInferredCuisine
        : true
      : exactRestPhrase || queryTerms.every((term) => restText.includes(term));

  const strictDishMatches = safeDishesWithEta.filter(({ dish }) => {
    if (queryTerms.length === 0) {
      if (intent.inferredMealSlot === 'breakfast') {
        const dishLower = dish.name.toLowerCase();
        const isBreakfast = BREAKFAST_DISH_KEYWORDS.some((kw) =>
          dishLower.includes(kw),
        );
        if (inferredCuisineLower) {
          return isBreakfast || restMatchesInferredCuisine;
        }
        return isBreakfast;
      }
      return true;
    }
    const dishLower = dish.name.toLowerCase();
    return (
      (rawPhrase && dishLower.includes(rawPhrase)) ||
      queryTerms.every((term) => dishLower.includes(term))
    );
  });

  if (
    strictDishMatches.length > 0 ||
    (queryTerms.length > 0
      ? strictRestMatch
      : intent.inferredMealSlot === 'breakfast'
        ? restMatchesInferredCuisine
        : restMatchesInferredCuisine || !inferredCuisineLower)
  ) {
    const candidatePool =
      strictDishMatches.length > 0
        ? strictDishMatches
        : strictRestMatch || restMatchesInferredCuisine
          ? safeDishesWithEta
          : [];

    if (candidatePool.length > 0) {
      const etas = candidatePool.map((entry) => entry.etaMins);
      const minEtaMins = Math.min(...etas);
      const maxEtaMins = Math.max(...etas);

      const matchScore =
        (exactRestPhrase ? 100 : 0) +
        (strictDishMatches.length > 0 ? 20 : 0) +
        restaurant.rating;

      return {
        kind: 'primary',
        score: matchScore,
        payload: {
          id: restaurant.id,
          name: sanitizeUntrustedText(restaurant.name),
          city: restaurant.city,
          cuisine: sanitizeUntrustedText(restaurant.cuisine),
          rating: restaurant.rating,
          price_band: restaurant.priceBand,
          open_hours: restaurant.openHours,
          is_open: restaurant.isOpen,
          eta_mins: minEtaMins,
          min_eta_mins: minEtaMins,
          max_eta_mins: maxEtaMins,
          description: sanitizeUntrustedText(restaurant.sanitizedDescription),
          safe_dish_count: candidatePool.length,
          matching_dishes: candidatePool
            .slice(0, 15)
            .map(({ dish, etaMins }) => formatDishDto(dish, etaMins)),
        },
      };
    }
  }

  if (queryTerms.length > 1) {
    const partialDishes = safeDishesWithEta.filter(({ dish }) => {
      const dishLower = dish.name.toLowerCase();
      return queryTerms.some((term) => dishLower.includes(term));
    });
    if (partialDishes.length > 0) {
      const minEtaMins = Math.min(...partialDishes.map((e) => e.etaMins));
      return {
        kind: 'partial',
        payload: {
          id: restaurant.id,
          name: sanitizeUntrustedText(restaurant.name),
          cuisine: sanitizeUntrustedText(restaurant.cuisine),
          eta_mins: minEtaMins,
          match_type: 'partial',
          matching_dishes: partialDishes
            .slice(0, 5)
            .map(({ dish, etaMins }) => formatDishDto(dish, etaMins)),
        },
      };
    }
  }

  return { kind: 'none' };
}

export async function searchRestaurants(
  profileUser: User,
  input: SearchCandidateFilters,
) {
  const intent = extractQueryIntent(input.query);
  // "no peanuts" in the query blocks every peanut-tagged dish, not just ones named "peanut".
  const user = applySessionConstraints(profileUser, {
    diet: input.diet,
    allergens: [
      ...(input.allergens ?? []),
      ...allergensFromExcludedTerms(intent.excludedTerms),
    ],
  });
  const userCity = normalizeCity(user.city) ?? user.city;
  const spiceRange = normalizeSpiceFilter(
    input.spice_level ?? intent.inferredSpice,
  );

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city: { equals: userCity, mode: 'insensitive' },
      isOpen: true,
      ...(input.min_rating !== undefined
        ? { rating: { gte: input.min_rating } }
        : {}),
    },
    include: {
      dishes: {
        where: {
          isAvailable: true,
          ...(input.max_price !== undefined
            ? { price: { lte: input.max_price } }
            : {}),
          ...(spiceRange
            ? {
                spiceLevel: {
                  gte: spiceRange.min,
                  lte: spiceRange.max,
                },
              }
            : {}),
        },
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      },
    },
    orderBy: { rating: 'desc' },
  });

  const primaryResults: Array<
    Extract<EvaluatedRestaurantCandidate, { kind: 'primary' }>
  > = [];
  const partialResults: Array<
    Extract<EvaluatedRestaurantCandidate, { kind: 'partial' }>['payload']
  > = [];

  for (const restaurant of restaurants) {
    const evaluated = evaluateRestaurantCandidate(user, restaurant, input);
    if (evaluated.kind === 'primary') {
      primaryResults.push(evaluated);
    } else if (evaluated.kind === 'partial') {
      partialResults.push(evaluated.payload);
    }
  }

  primaryResults.sort((a, b) => b.score - a.score);
  const quantity = input.quantity;
  const withQuantityTotal = <T extends { price: number }>(dish: T) =>
    quantity !== undefined
      ? {
          ...dish,
          total_for_quantity: calculatePricing([{ unitPrice: dish.price, quantity }])
            .totalAmount,
        }
      : dish;

  const restaurantsOut = primaryResults.map((r) => ({
    ...r.payload,
    matching_dishes: r.payload.matching_dishes.map(withQuantityTotal),
  }));
  const alternatives =
    restaurantsOut.length === 0 && partialResults.length > 0
      ? partialResults.slice(0, 5).map((p) => ({
          ...p,
          matching_dishes: p.matching_dishes.map(withQuantityTotal),
        }))
      : undefined;

  return {
    city: userCity,
    user_diet: user.diet,
    user_allergens: user.allergens,
    total_matches: restaurantsOut.length,
    restaurants: restaurantsOut,
    ...(alternatives ? { alternative_suggestions: alternatives } : {}),
    quantity_estimate:
      quantity !== undefined
        ? buildQuantityEstimate(user, quantity, restaurantsOut, alternatives, restaurants)
        : null,
  };
}

/**
 * Prices the requested quantity from what the agent will actually offer: the matching
 * dishes, else the alternative suggestions, else the cheapest dish in the city that is
 * safe for this user (so "10 biryanis" still gets a total when no biryani exists).
 */
function buildQuantityEstimate(
  user: User,
  quantity: number,
  matches: ReadonlyArray<{ matching_dishes: ReadonlyArray<{ price: number }> }>,
  alternatives: ReadonlyArray<{ matching_dishes: ReadonlyArray<{ price: number }> }> | undefined,
  cityRestaurants: SearchCandidateRestaurant[],
) {
  const pricesOf = (
    groups: ReadonlyArray<{ matching_dishes: ReadonlyArray<{ price: number }> }>,
  ) => groups.flatMap((g) => g.matching_dishes.map((d) => d.price));

  const matchPrices = pricesOf(matches);
  if (matchPrices.length > 0) {
    return estimateQuantityTotal(quantity, matchPrices, user.budget, 'matching_dishes');
  }
  const alternativePrices = alternatives ? pricesOf(alternatives) : [];
  if (alternativePrices.length > 0) {
    return estimateQuantityTotal(
      quantity,
      alternativePrices,
      user.budget,
      'alternative_suggestions',
    );
  }
  let cheapest: number | undefined;
  for (const restaurant of cityRestaurants) {
    for (const dish of restaurant.dishes) {
      if (
        dish.isAvailable &&
        (cheapest === undefined || dish.price < cheapest) &&
        evaluateDishSafety(user, dish, restaurant).safe
      ) {
        cheapest = dish.price;
      }
    }
  }
  return cheapest === undefined
    ? null
    : estimateQuantityTotal(quantity, [cheapest], user.budget, 'cheapest_safe_dish');
}

export async function getMenu(
  profileUser: User,
  input: {
    restaurant_id: string;
    max_price?: number;
    spice_level?: SpiceInput;
    include_incompatible?: boolean;
    diet?: string;
    allergens?: string[];
  },
) {
  const user = applySessionConstraints(profileUser, input);
  const restaurantId = normalizeCatalogId(input.restaurant_id);
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: {
      dishes: {
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      },
    },
  });

  if (!restaurant) {
    throw new GuardrailError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant "${restaurantId}" was not found.`,
      { restaurantId },
      404,
    );
  }

  const userCity = normalizeCity(user.city) ?? user.city;
  const restCity = normalizeCity(restaurant.city) ?? restaurant.city;
  if (userCity !== restCity) {
    throw new GuardrailError(
      'CITY_MISMATCH',
      `Restaurant "${restaurant.name}" is in ${restaurant.city}, which does not match your city (${user.city}).`,
      { userCity: user.city, restaurantCity: restaurant.city },
      400,
    );
  }

  const spiceRange = normalizeSpiceFilter(input.spice_level);
  const safeDishes: Array<
    ReturnType<typeof formatDishDto> & {
      is_available: boolean;
      is_safe: boolean;
    }
  > = [];
  const incompatibleDishes: Array<{
    id: string;
    name: string;
    price: number;
    diet_type: string;
    allergens: string[];
    is_safe: boolean;
    blocked_reasons: string[];
  }> = [];

  for (const dish of restaurant.dishes) {
    if (input.max_price !== undefined && dish.price > input.max_price) continue;
    if (
      spiceRange &&
      (dish.spiceLevel < spiceRange.min || dish.spiceLevel > spiceRange.max)
    ) {
      continue;
    }

    const safety = evaluateDishSafety(user, dish, restaurant);
    if (safety.safe) {
      const dishEta = calculateEtaMins(
        dish.prepTimeMins,
        user.lat,
        user.lng,
        restaurant.lat,
        restaurant.lng,
      );
      safeDishes.push({
        ...formatDishDto(dish, dishEta),
        is_available: dish.isAvailable,
        is_safe: true,
      });
    } else if (input.include_incompatible === true) {
      incompatibleDishes.push({
        id: dish.id,
        name: sanitizeUntrustedText(dish.name),
        price: dish.price,
        diet_type: dish.dietType,
        allergens: dish.allergens,
        is_safe: false,
        blocked_reasons: safety.violations.map((v) => v.code),
      });
    }
  }

  const fallbackEta = calculateEtaMins(
    20,
    user.lat,
    user.lng,
    restaurant.lat,
    restaurant.lng,
  );
  const etas = safeDishes.map((d) => d.eta_mins);
  const minEtaMins = etas.length > 0 ? Math.min(...etas) : fallbackEta;
  const maxEtaMins = etas.length > 0 ? Math.max(...etas) : fallbackEta;

  return {
    restaurant: {
      id: restaurant.id,
      name: sanitizeUntrustedText(restaurant.name),
      city: restaurant.city,
      cuisine: sanitizeUntrustedText(restaurant.cuisine),
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      open_hours: restaurant.openHours,
      eta_mins: minEtaMins,
      min_eta_mins: minEtaMins,
      max_eta_mins: maxEtaMins,
      description: sanitizeUntrustedText(restaurant.sanitizedDescription),
    },
    user_constraints: {
      city: user.city,
      diet: user.diet,
      allergens: user.allergens,
      budget: user.budget,
    },
    safe_dishes: safeDishes,
    ...(input.include_incompatible === true
      ? { incompatible_dishes: incompatibleDishes }
      : {}),
    // Closed restaurants still show their menu (so an agent can explain), but every
    // dish fails evaluateDishSafety with RESTAURANT_CLOSED, so safe_dishes is empty and
    // add_to_cart / preview_order / place_order all reject it.
    notice: restaurant.isOpen
      ? null
      : `Restaurant "${sanitizeUntrustedText(restaurant.name)}" (${restaurant.id}) is currently closed and cannot take orders. Suggest an open restaurant instead.`,
  };
}
