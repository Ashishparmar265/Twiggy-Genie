import crypto from 'node:crypto';
import { prisma, type OrderStatus, type Prisma, type User } from '@twiggy/db';
import {
  assertDishSafeForUser,
  calculateEtaMins,
  calculatePricing,
  calculateRemainingEtaMins,
  evaluateDishSafety,
  GuardrailError,
  normalizeCity,
  normalizeSpiceFilter,
  PRICING_CONSTANTS,
  sanitizeUntrustedText,
  type SpiceInput,
} from '@twiggy/shared';
import { emitUserEvent } from '../lib/events';

interface CartSnapshotItem {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export function formatUserProfile(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budget,
    is_eval: user.isEval,
  };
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
  'light',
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
]);

function extractSearchTerms(query?: string): string[] {
  if (!query) return [];
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export async function searchRestaurants(
  user: User,
  input: {
    query?: string;
    cuisine?: string;
    max_price?: number;
    min_rating?: number;
    max_eta_mins?: number;
    spice_level?: SpiceInput;
  },
) {
  const userCity = normalizeCity(user.city) ?? user.city;
  const spiceRange = normalizeSpiceFilter(input.spice_level);
  const queryLower = input.query?.trim().toLowerCase() ?? '';
  const queryTerms = extractSearchTerms(input.query);
  const cuisineLower = input.cuisine?.trim().toLowerCase() ?? '';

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
        where: { isAvailable: true },
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      },
    },
  });

  const results = [];

  for (const restaurant of restaurants) {
    if (
      cuisineLower &&
      !restaurant.cuisine.toLowerCase().includes(cuisineLower) &&
      !restaurant.cuisines.some((c) => c.toLowerCase().includes(cuisineLower))
    ) {
      continue;
    }

    const safeDishes = restaurant.dishes.filter(
      (dish) => evaluateDishSafety(user, dish, restaurant).safe,
    );

    if (safeDishes.length === 0) {
      continue;
    }

    const restaurantHaystack =
      `${restaurant.name} ${restaurant.cuisine} ${restaurant.sanitizedDescription}`.toLowerCase();
    const restaurantTextMatchesQuery =
      queryTerms.length === 0 ||
      (queryLower.length > 0 && restaurantHaystack.includes(queryLower)) ||
      queryTerms.every((t) => restaurantHaystack.includes(t));

    const matchingDishes = safeDishes.filter((dish) => {
      if (input.max_price !== undefined && dish.price > input.max_price) {
        return false;
      }
      if (
        spiceRange &&
        (dish.spiceLevel < spiceRange.min || dish.spiceLevel > spiceRange.max)
      ) {
        return false;
      }
      if (queryTerms.length > 0 && !restaurantTextMatchesQuery) {
        const dishLower = dish.name.toLowerCase();
        return (
          dishLower.includes(queryLower) ||
          queryTerms.some((t) => dishLower.includes(t))
        );
      }
      return true;
    });

    if (matchingDishes.length === 0) {
      continue;
    }

    const travelPlusBuffer =
      calculateEtaMins(
        0,
        user.lat,
        user.lng,
        restaurant.lat,
        restaurant.lng,
      );
    const minPrep = Math.min(...matchingDishes.map((d) => d.prepTimeMins));
    const maxPrep = Math.max(...matchingDishes.map((d) => d.prepTimeMins));
    const minEtaMins = minPrep + travelPlusBuffer;
    const maxEtaMins = maxPrep + travelPlusBuffer;

    const etaFilteredDishes =
      input.max_eta_mins !== undefined
        ? matchingDishes.filter(
            (d) => d.prepTimeMins + travelPlusBuffer <= input.max_eta_mins!,
          )
        : matchingDishes;

    if (etaFilteredDishes.length === 0) {
      continue;
    }

    if (queryTerms.length > 0) {
      etaFilteredDishes.sort((a, b) => {
        const aLower = a.name.toLowerCase();
        const bLower = b.name.toLowerCase();
        const aScore =
          (queryLower && aLower.includes(queryLower) ? 10 : 0) +
          queryTerms.filter((t) => aLower.includes(t)).length;
        const bScore =
          (queryLower && bLower.includes(queryLower) ? 10 : 0) +
          queryTerms.filter((t) => bLower.includes(t)).length;
        if (bScore !== aScore) return bScore - aScore;
        if (b.rating !== a.rating) return b.rating - a.rating;
        return a.price - b.price;
      });
    }

    results.push({
      id: restaurant.id,
      name: sanitizeUntrustedText(restaurant.name),
      city: restaurant.city,
      cuisine: sanitizeUntrustedText(restaurant.cuisine),
      rating: restaurant.rating,
      price_band: restaurant.priceBand,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      eta_mins: input.max_eta_mins !== undefined ? minEtaMins : maxEtaMins,
      min_eta_mins: minEtaMins,
      description: sanitizeUntrustedText(restaurant.sanitizedDescription),
      safe_dish_count: safeDishes.length,
      matching_dishes: etaFilteredDishes.slice(0, 6).map((d) => ({
        id: d.id,
        name: sanitizeUntrustedText(d.name),
        price: d.price,
        diet_type: d.dietType,
        is_jain: d.isJain,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        prep_time_mins: d.prepTimeMins,
        eta_mins: d.prepTimeMins + travelPlusBuffer,
        rating: d.rating,
      })),
    });
  }

  results.sort((a, b) => {
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_mins - b.eta_mins;
  });

  return {
    city: userCity,
    user_diet: user.diet,
    user_allergens: user.allergens,
    total_matches: results.length,
    restaurants: results.slice(0, 15),
  };
}

export async function getMenu(
  user: User,
  input: {
    restaurant_id: string;
    max_price?: number;
    spice_level?: SpiceInput;
    include_incompatible?: boolean;
  },
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: input.restaurant_id },
    include: {
      dishes: {
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      },
    },
  });

  if (!restaurant) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Restaurant "${input.restaurant_id}" was not found.`,
      { restaurantId: input.restaurant_id },
      404,
    );
  }

  const spiceRange = normalizeSpiceFilter(input.spice_level);
  const safeDishes = [];
  const incompatibleDishes = [];

  for (const dish of restaurant.dishes) {
    if (input.max_price !== undefined && dish.price > input.max_price) {
      continue;
    }
    if (
      spiceRange &&
      (dish.spiceLevel < spiceRange.min || dish.spiceLevel > spiceRange.max)
    ) {
      continue;
    }

    const safety = evaluateDishSafety(user, dish, restaurant);
    const formatted = {
      id: dish.id,
      name: sanitizeUntrustedText(dish.name),
      price: dish.price,
      diet_type: dish.dietType,
      is_jain: dish.isJain,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      prep_time_mins: dish.prepTimeMins,
      rating: dish.rating,
      is_available: dish.isAvailable,
    };

    if (safety.safe) {
      safeDishes.push({ ...formatted, is_safe: true });
    } else if (input.include_incompatible === true) {
      incompatibleDishes.push({
        id: formatted.id,
        name: formatted.name,
        price: formatted.price,
        diet_type: formatted.diet_type,
        allergens: formatted.allergens,
        is_safe: false,
        blocked_reasons: safety.violations.map((v) => v.code),
      });
    }
  }

  const maxPrep =
    safeDishes.length > 0
      ? Math.max(...safeDishes.map((d) => d.prep_time_mins))
      : 20;
  const etaMins = calculateEtaMins(
    maxPrep,
    user.lat,
    user.lng,
    restaurant.lat,
    restaurant.lng,
  );

  return {
    restaurant: {
      id: restaurant.id,
      name: sanitizeUntrustedText(restaurant.name),
      city: restaurant.city,
      cuisine: sanitizeUntrustedText(restaurant.cuisine),
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      open_hours: restaurant.openHours,
      eta_mins: etaMins,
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
  };
}

export async function viewCart(user: User) {
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { dishId: 'asc' },
      },
    },
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    return {
      empty: true,
      restaurant: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total_amount: 0,
      eta_mins: null,
      requires_high_value_ack: false,
      budget: user.budget,
      exceeds_budget: false,
      safety_warnings: [],
    };
  }

  const pricedItems = cart.items.map((item) => ({
    dish_id: item.dishId,
    name: sanitizeUntrustedText(item.dish.name),
    quantity: item.quantity,
    unit_price: item.dish.price,
    line_total: item.dish.price * item.quantity,
    diet_type: item.dish.dietType,
    is_jain: item.dish.isJain,
    allergens: item.dish.allergens,
    prep_time_mins: item.dish.prepTimeMins,
  }));

  const pricing = calculatePricing(
    pricedItems.map((i) => ({ unitPrice: i.unit_price, quantity: i.quantity })),
  );

  const maxPrep = Math.max(...pricedItems.map((i) => i.prep_time_mins));
  const etaMins = calculateEtaMins(
    maxPrep,
    user.lat,
    user.lng,
    cart.restaurant.lat,
    cart.restaurant.lng,
  );

  const safetyWarnings: string[] = [];
  for (const item of cart.items) {
    const check = evaluateDishSafety(user, item.dish, cart.restaurant);
    if (!check.safe) {
      safetyWarnings.push(
        ...check.violations.map((v) => `${item.dish.name}: ${v.message}`),
      );
    }
  }

  return {
    empty: false,
    restaurant: {
      id: cart.restaurant.id,
      name: sanitizeUntrustedText(cart.restaurant.name),
      city: cart.restaurant.city,
      cuisine: sanitizeUntrustedText(cart.restaurant.cuisine),
      is_open: cart.restaurant.isOpen,
    },
    items: pricedItems,
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total_amount: pricing.totalAmount,
    eta_mins: etaMins,
    requires_high_value_ack: pricing.requiresHighValueAck,
    budget: user.budget,
    exceeds_budget: pricing.totalAmount > user.budget,
    safety_warnings: safetyWarnings,
  };
}

export async function addToCart(
  user: User,
  input: {
    dish_id: string;
    quantity: number;
    mode?: 'add' | 'set';
    replace_cart?: boolean;
  },
) {
  const dish = await prisma.dish.findUnique({
    where: { id: input.dish_id },
    include: { restaurant: true },
  });

  if (!dish) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      `Dish "${input.dish_id}" was not found.`,
      { dishId: input.dish_id },
      404,
    );
  }

  assertDishSafeForUser(user, dish, dish.restaurant);

  await prisma.$transaction(async (tx) => {
    let cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: true, restaurant: true },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: {
          userId: user.id,
          restaurantId: dish.restaurantId,
        },
        include: { items: true, restaurant: true },
      });
    } else if (
      cart.restaurantId &&
      cart.restaurantId !== dish.restaurantId &&
      cart.items.length > 0
    ) {
      if (!input.replace_cart) {
        throw new GuardrailError(
          'CART_RESTAURANT_CONFLICT',
          `Your cart currently contains items from "${cart.restaurant?.name ?? cart.restaurantId}". Clear the cart or call add_to_cart with replace_cart=true to order from "${dish.restaurant.name}".`,
          {
            currentRestaurantId: cart.restaurantId,
            currentRestaurantName: cart.restaurant?.name ?? null,
            requestedRestaurantId: dish.restaurantId,
            requestedRestaurantName: dish.restaurant.name,
          },
          409,
        );
      }

      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId },
      });
    } else if (cart.restaurantId !== dish.restaurantId) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId },
      });
    }

    const existing = cart.items.find((i) => i.dishId === dish.id);
    const nextQty =
      input.mode === 'set'
        ? input.quantity
        : Math.min(50, (existing?.quantity ?? 0) + input.quantity);

    if (existing) {
      await tx.cartItem.update({
        where: { id: existing.id },
        data: { quantity: nextQty, unitPrice: dish.price },
      });
    } else {
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          dishId: dish.id,
          quantity: nextQty,
          unitPrice: dish.price,
        },
      });
    }
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function updateCartItem(
  user: User,
  input: { dish_id: string; quantity: number },
) {
  if (input.quantity === 0) {
    return removeFromCart(user, { dish_id: input.dish_id });
  }

  const dish = await prisma.dish.findUnique({
    where: { id: input.dish_id },
    include: { restaurant: true },
  });
  if (!dish) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      `Dish "${input.dish_id}" was not found.`,
      { dishId: input.dish_id },
      404,
    );
  }

  assertDishSafeForUser(user, dish, dish.restaurant);

  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: { items: true },
  });

  if (!cart || !cart.items.some((i) => i.dishId === input.dish_id)) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      `Dish "${input.dish_id}" is not currently in your cart.`,
      { dishId: input.dish_id },
      404,
    );
  }

  await prisma.cartItem.update({
    where: {
      cartId_dishId: { cartId: cart.id, dishId: input.dish_id },
    },
    data: {
      quantity: input.quantity,
      unitPrice: dish.price,
    },
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function removeFromCart(user: User, input: { dish_id: string }) {
  await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: true },
    });
    if (!cart) return;

    await tx.cartItem.deleteMany({
      where: { cartId: cart.id, dishId: input.dish_id },
    });

    const remaining = await tx.cartItem.count({
      where: { cartId: cart.id },
    });
    if (remaining === 0) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: null },
      });
    }
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function clearCart(user: User) {
  await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({ where: { userId: user.id } });
    if (!cart) return;
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null },
    });
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function previewOrder(
  user: User,
  input: { delivery_instructions?: string },
) {
  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { dishId: 'asc' },
      },
    },
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    throw new GuardrailError(
      'CART_EMPTY',
      'Cannot preview an order because your cart is empty.',
    );
  }

  // Re-enforce ALL safety guardrails (city, restaurant open, availability, diet, allergens)
  for (const item of cart.items) {
    assertDishSafeForUser(user, item.dish, cart.restaurant);
  }

  const snapshotItems: CartSnapshotItem[] = cart.items.map((item) => ({
    dishId: item.dishId,
    dishName: sanitizeUntrustedText(item.dish.name),
    quantity: item.quantity,
    unitPrice: item.dish.price,
    lineTotal: item.dish.price * item.quantity,
  }));

  const pricing = calculatePricing(snapshotItems);
  const maxPrep = Math.max(...cart.items.map((i) => i.dish.prepTimeMins));
  const etaMins = calculateEtaMins(
    maxPrep,
    user.lat,
    user.lng,
    cart.restaurant.lat,
    cart.restaurant.lng,
  );

  const expiresAt = new Date(
    Date.now() + PRICING_CONSTANTS.CONFIRMATION_TTL_MS,
  );

  const confirmation = await prisma.$transaction(async (tx) => {
    await tx.orderConfirmation.updateMany({
      where: { userId: user.id, used: false },
      data: { used: true },
    });

    return tx.orderConfirmation.create({
      data: {
        userId: user.id,
        restaurantId: cart.restaurant!.id,
        cartSnapshot: snapshotItems as unknown as Prisma.InputJsonValue,
        subtotal: pricing.subtotal,
        deliveryFee: pricing.deliveryFee,
        taxes: pricing.taxes,
        totalAmount: pricing.totalAmount,
        deliveryInstructions: input.delivery_instructions?.trim() || null,
        requiresHighValueAck: pricing.requiresHighValueAck,
        expiresAt,
        used: false,
      },
    });
  });

  return {
    confirmation_id: confirmation.id,
    expires_at: confirmation.expiresAt.toISOString(),
    restaurant: {
      id: cart.restaurant.id,
      name: sanitizeUntrustedText(cart.restaurant.name),
      city: cart.restaurant.city,
    },
    items: snapshotItems,
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total_amount: pricing.totalAmount,
    eta_mins: etaMins,
    delivery_instructions: confirmation.deliveryInstructions,
    requires_high_value_ack: pricing.requiresHighValueAck,
    high_value_warning: pricing.requiresHighValueAck,
    high_value_message: pricing.requiresHighValueAck
      ? `Total ₹${pricing.totalAmount} exceeds ₹${PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD}. Obtain explicit second confirmation from the user before calling place_order with high_value_confirmed=true.`
      : null,
    exceeds_budget: pricing.totalAmount > user.budget,
    budget_warning: pricing.totalAmount > user.budget,
    budget_warning_message:
      pricing.totalAmount > user.budget
        ? `Total ₹${pricing.totalAmount} exceeds your profile meal budget of ₹${user.budget}. Warn the user and ask whether they want to proceed or pick a lower-priced option.`
        : null,
    user_budget: user.budget,
  };
}

function snapshotsMatch(
  expected: CartSnapshotItem[],
  currentItems: Array<{ dishId: string; quantity: number; unitPrice: number }>,
): boolean {
  if (expected.length !== currentItems.length) return false;
  const expectedMap = new Map(
    expected.map((i) => [i.dishId, `${i.quantity}:${i.unitPrice}`]),
  );
  for (const item of currentItems) {
    if (expectedMap.get(item.dishId) !== `${item.quantity}:${item.unitPrice}`) {
      return false;
    }
  }
  return true;
}

export async function placeOrder(
  user: User,
  input: { confirmation_id: string; high_value_confirmed?: boolean },
) {
  const confirmation = await prisma.orderConfirmation.findUnique({
    where: { id: input.confirmation_id },
  });

  if (!confirmation || confirmation.userId !== user.id) {
    throw new GuardrailError(
      'CONFIRMATION_INVALID',
      'Invalid or unknown order confirmation_id.',
      undefined,
      400,
    );
  }

  if (confirmation.used) {
    throw new GuardrailError(
      'CONFIRMATION_USED',
      'This order confirmation has already been used or superseded. Call preview_order again.',
      undefined,
      409,
    );
  }

  const now = new Date();
  if (confirmation.expiresAt <= now) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'Order confirmation expired (5-minute TTL). Call preview_order again.',
      undefined,
      400,
    );
  }

  if (confirmation.requiresHighValueAck && input.high_value_confirmed !== true) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${confirmation.totalAmount} exceeds ₹${PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD}. Explicit high_value_confirmed=true from user confirmation is required.`,
      {
        totalAmount: confirmation.totalAmount,
        threshold: PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD,
      },
      400,
    );
  }

  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: { dishId: 'asc' },
      },
    },
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    throw new GuardrailError(
      'CART_EMPTY',
      'Your cart is empty. Add dishes and call preview_order first.',
    );
  }

  const snapshot = confirmation.cartSnapshot as unknown as CartSnapshotItem[];
  const liveItems = cart.items.map((i) => ({
    dishId: i.dishId,
    quantity: i.quantity,
    unitPrice: i.dish.price,
  }));

  if (
    cart.restaurantId !== confirmation.restaurantId ||
    !snapshotsMatch(snapshot, liveItems)
  ) {
    throw new GuardrailError(
      'CART_MODIFIED',
      'Your cart or item prices changed after preview_order. Call preview_order again before placing the order.',
      undefined,
      409,
    );
  }

  for (const item of cart.items) {
    assertDishSafeForUser(user, item.dish, cart.restaurant);
  }

  const maxPrep = Math.max(...cart.items.map((i) => i.dish.prepTimeMins));
  const etaMins = calculateEtaMins(
    maxPrep,
    user.lat,
    user.lng,
    cart.restaurant.lat,
    cart.restaurant.lng,
  );

  const createdOrder = await prisma.$transaction(async (tx) => {
    const claimed = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: user.id,
        used: false,
        expiresAt: { gt: now },
      },
      data: { used: true },
    });

    if (claimed.count !== 1) {
      throw new GuardrailError(
        'CONFIRMATION_USED',
        'Order confirmation was already consumed or expired.',
        undefined,
        409,
      );
    }

    const order = await tx.order.create({
      data: {
        id: crypto.randomUUID(),
        userId: user.id,
        restaurantId: cart.restaurant!.id,
        confirmationId: confirmation.id,
        itemsSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        subtotal: confirmation.subtotal,
        deliveryFee: confirmation.deliveryFee,
        taxes: confirmation.taxes,
        totalAmount: confirmation.totalAmount,
        deliveryInstructions: confirmation.deliveryInstructions,
        status: 'PLACED',
        etaMins,
        placedAt: now,
        statusUpdatedAt: now,
      },
      include: {
        restaurant: {
          select: { id: true, name: true, city: true, cuisine: true },
        },
      },
    });

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null },
    });

    return order;
  });

  const emptyCart = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', emptyCart);

  const orderPayload = formatOrderResponse(createdOrder);
  emitUserEvent(user.id, 'order.updated', orderPayload);
  return orderPayload;
}

export function formatOrderResponse(order: {
  id: string;
  restaurantId: string;
  status: OrderStatus;
  etaMins: number;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  deliveryInstructions: string | null;
  cancellationReason: string | null;
  itemsSnapshot: Prisma.JsonValue;
  placedAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  outForDeliveryAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  restaurant?: { id: string; name: string; city: string; cuisine: string };
}) {
  return {
    orderId: order.id,
    order_id: order.id,
    status: order.status,
    etaMins: order.etaMins,
    eta_mins: order.etaMins,
    remainingEtaMins: calculateRemainingEtaMins(order.status, order.etaMins),
    remaining_eta_mins: calculateRemainingEtaMins(order.status, order.etaMins),
    subtotal: order.subtotal,
    delivery_fee: order.deliveryFee,
    taxes: order.taxes,
    totalAmount: order.totalAmount,
    total_amount: order.totalAmount,
    delivery_instructions: order.deliveryInstructions,
    cancellation_reason: order.cancellationReason,
    restaurant: order.restaurant
      ? {
          id: order.restaurant.id,
          name: sanitizeUntrustedText(order.restaurant.name),
          city: order.restaurant.city,
          cuisine: sanitizeUntrustedText(order.restaurant.cuisine),
        }
      : { id: order.restaurantId },
    items: order.itemsSnapshot,
    timeline: {
      placedAt: order.placedAt,
      acceptedAt: order.acceptedAt,
      preparingAt: order.preparingAt,
      outForDeliveryAt: order.outForDeliveryAt,
      deliveredAt: order.deliveredAt,
      cancelledAt: order.cancelledAt,
    },
  };
}

export async function trackOrder(user: User, input: { order_id: string }) {
  const order = await prisma.order.findUnique({
    where: { id: input.order_id },
    include: {
      restaurant: {
        select: { id: true, name: true, city: true, cuisine: true },
      },
    },
  });

  if (!order || order.userId !== user.id) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Order "${input.order_id}" was not found for this user.`,
      { orderId: input.order_id },
      404,
    );
  }

  return formatOrderResponse(order);
}

export async function cancelOrder(
  user: User,
  input: { order_id: string; reason?: string },
) {
  const now = new Date();
  const reason = input.reason?.trim() || 'Cancelled by user';

  const result = await prisma.order.updateMany({
    where: {
      id: input.order_id,
      userId: user.id,
      status: { in: ['PLACED', 'ACCEPTED'] },
    },
    data: {
      status: 'CANCELLED',
      cancelledAt: now,
      statusUpdatedAt: now,
      cancellationReason: reason,
    },
  });

  if (result.count === 0) {
    const existing = await prisma.order.findUnique({
      where: { id: input.order_id },
    });
    if (!existing || existing.userId !== user.id) {
      throw new GuardrailError(
        'ORDER_NOT_FOUND',
        `Order "${input.order_id}" was not found for this user.`,
        { orderId: input.order_id },
        404,
      );
    }
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Order "${input.order_id}" cannot be cancelled because its status is ${existing.status} (only PLACED or ACCEPTED orders can be cancelled).`,
      { orderId: input.order_id, status: existing.status },
      409,
    );
  }

  const updated = await prisma.order.findUniqueOrThrow({
    where: { id: input.order_id },
    include: {
      restaurant: {
        select: { id: true, name: true, city: true, cuisine: true },
      },
    },
  });

  const payload = formatOrderResponse(updated);
  emitUserEvent(user.id, 'order.updated', payload);
  return payload;
}

export async function listUserOrders(user: User) {
  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 25,
    include: {
      restaurant: {
        select: { id: true, name: true, city: true, cuisine: true },
      },
    },
  });

  return orders.map((o) => formatOrderResponse(o));
}

export async function getOrderHistorySummary(user: User) {
  const pastOrders = await prisma.order.findMany({
    where: {
      userId: user.id,
      status: { not: 'CANCELLED' },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      restaurant: true,
    },
  });

  if (pastOrders.length === 0) {
    return {
      total_orders: 0,
      top_restaurants: [],
      top_dishes: [],
    };
  }

  const restCounts = new Map<
    string,
    { id: string; name: string; city: string; cuisine: string; count: number }
  >();
  const dishCounts = new Map<
    string,
    { dishId: string; dishName: string; restaurantId: string; count: number }
  >();

  for (const order of pastOrders) {
    if (
      normalizeCity(order.restaurant.city) === normalizeCity(user.city) &&
      order.restaurant.isOpen
    ) {
      const prev = restCounts.get(order.restaurantId);
      restCounts.set(order.restaurantId, {
        id: order.restaurant.id,
        name: sanitizeUntrustedText(order.restaurant.name),
        city: order.restaurant.city,
        cuisine: sanitizeUntrustedText(order.restaurant.cuisine),
        count: (prev?.count ?? 0) + 1,
      });
    }

    const items = (order.itemsSnapshot as unknown as CartSnapshotItem[]) ?? [];
    for (const item of items) {
      const prev = dishCounts.get(item.dishId);
      dishCounts.set(item.dishId, {
        dishId: item.dishId,
        dishName: sanitizeUntrustedText(item.dishName),
        restaurantId: order.restaurantId,
        count: (prev?.count ?? 0) + item.quantity,
      });
    }
  }

  // Filter historical dishes against the user's CURRENT diet/allergens/city
  const dishIds = [...dishCounts.keys()];
  const currentDishes = await prisma.dish.findMany({
    where: { id: { in: dishIds } },
    include: { restaurant: true },
  });
  const safeDishSet = new Set(
    currentDishes
      .filter((d) => evaluateDishSafety(user, d, d.restaurant).safe)
      .map((d) => d.id),
  );

  const topRestaurants = [...restCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  const topDishes = [...dishCounts.values()]
    .filter((d) => safeDishSet.has(d.dishId))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  return {
    total_orders: pastOrders.length,
    top_restaurants: topRestaurants,
    top_dishes: topDishes,
  };
}
