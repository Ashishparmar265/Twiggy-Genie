import { prisma, type User } from '@twiggy/db';
import {
  buildContextHeadline,
  calculateEtaMins,
  evaluateDishSafety,
  dishBaseName,
  getIstTimeContext,
  normalizeCity,
  sanitizeUntrustedText,
  scoreDishForContext,
  type TimeSlot,
  type WeatherCondition,
} from '@twiggy/shared';
import { getOrderHistorySummary } from './order.service';
import { getCityWeather } from './weather.service';

export async function getContextualSuggestions(
  user: User,
  input?: {
    weather_override?: WeatherCondition;
    time_slot_override?: TimeSlot;
    limit?: number;
  },
) {
  const userCity = normalizeCity(user.city) ?? user.city;
  const limit = Math.max(1, Math.min(12, input?.limit ?? 6));

  const [weather, history, restaurants] = await Promise.all([
    getCityWeather({
      city: userCity,
      lat: user.lat,
      lng: user.lng,
      weatherOverride: input?.weather_override,
    }),
    getOrderHistorySummary(user),
    prisma.restaurant.findMany({
      where: {
        city: { equals: userCity, mode: 'insensitive' },
        isOpen: true,
      },
      include: {
        dishes: {
          where: { isAvailable: true },
        },
      },
    }),
  ]);

  const timeCtx = getIstTimeContext(new Date(), input?.time_slot_override);
  const favDishIds = new Set(history.top_dishes.map((d) => d.dishId));

  const scored: Array<{
    score: number;
    restaurantId: string;
    item: {
      id: string;
      name: string;
      price: number;
      diet_type: string;
      is_jain: boolean;
      spice_level: number;
      allergens: string[];
      prep_time_mins: number;
      eta_mins: number;
      rating: number;
      restaurant_id: string;
      restaurant_name: string;
      restaurant_cuisine: string;
      restaurant_rating: number;
      reason: string;
      reason_hinglish: string;
    };
  }> = [];

  for (const restaurant of restaurants) {
    for (const dish of restaurant.dishes) {
      if (!evaluateDishSafety(user, dish, restaurant).safe) {
        continue;
      }

      const etaMins = calculateEtaMins(
        dish.prepTimeMins,
        user.lat,
        user.lng,
        restaurant.lat,
        restaurant.lng,
      );

      const { score, reason, reasonHinglish } = scoreDishForContext({
        dish: {
          dishName: dish.name,
          restaurantCuisine: restaurant.cuisine,
          price: dish.price,
          spiceLevel: dish.spiceLevel,
          prepTimeMins: dish.prepTimeMins,
          rating: dish.rating,
          etaMins,
          isHistoryFavorite: favDishIds.has(dish.id),
        },
        timeSlot: timeCtx.timeSlot,
        weatherCondition: weather.condition,
        userBudget: user.budget,
      });

      scored.push({
        score,
        restaurantId: restaurant.id,
        item: {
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
          restaurant_id: restaurant.id,
          restaurant_name: sanitizeUntrustedText(restaurant.name),
          restaurant_cuisine: sanitizeUntrustedText(restaurant.cuisine),
          restaurant_rating: restaurant.rating,
          reason,
          reason_hinglish: reasonHinglish,
        },
      });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.item.rating - a.item.rating ||
      a.item.eta_mins - b.item.eta_mins,
  );

  // Keep the best-scoring copy of each dish (sizes and combos count as one dish)
  // and at most 2 picks per restaurant.
  const perRestaurantCount = new Map<string, number>();
  const seenDishes = new Set<string>();
  const diversePicks = [];
  for (const candidate of scored) {
    const count = perRestaurantCount.get(candidate.restaurantId) ?? 0;
    if (count >= 2) continue;
    const baseName = dishBaseName(candidate.item.name);
    if (seenDishes.has(baseName)) continue;
    seenDishes.add(baseName);
    perRestaurantCount.set(candidate.restaurantId, count + 1);
    diversePicks.push(candidate.item);
    if (diversePicks.length >= limit) break;
  }

  const headlines = buildContextHeadline({
    city: userCity,
    timeSlot: timeCtx.timeSlot,
    weatherCondition: weather.condition,
    tempC: weather.tempC,
  });

  return {
    context: {
      city: userCity,
      local_time_ist: timeCtx.localTimeIST,
      time_slot: timeCtx.timeSlot,
      time_label: timeCtx.label,
      weather_condition: weather.condition,
      temp_c: weather.tempC,
      weather_description: weather.description,
      is_live_weather: weather.isLive,
      is_override: weather.isOverride || Boolean(input?.time_slot_override),
    },
    headline: headlines.en,
    headline_hinglish: headlines.hi,
    suggestions: diversePicks,
  };
}
