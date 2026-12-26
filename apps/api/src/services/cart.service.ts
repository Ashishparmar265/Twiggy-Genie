import crypto from 'node:crypto';
import { prisma, type User } from '@twiggy/db';
import {
  applySessionConstraints,
  assertDishSafeForUser,
  calculateEtaMins,
  calculatePricing,
  evaluateDishSafety,
  GuardrailError,
  normalizeCatalogId,
  sanitizeUntrustedText,
} from '@twiggy/shared';
import { emitUserEvent } from '../lib/events';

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
  profileUser: User,
  input: {
    dish_id: string;
    quantity: number;
    mode?: 'add' | 'set';
    replace_cart?: boolean;
    diet?: string;
    allergens?: string[];
  },
) {
  const user = applySessionConstraints(profileUser, input);
  input = { ...input, dish_id: normalizeCatalogId(input.dish_id) };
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
    await tx.$executeRaw`
      INSERT INTO carts (id, user_id, restaurant_id, created_at, updated_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${dish.restaurantId}, NOW(), NOW())
      ON CONFLICT (user_id) DO NOTHING
    `;
    await tx.$queryRaw`SELECT id FROM carts WHERE user_id = ${user.id} FOR UPDATE`;

    const cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: true, restaurant: true },
    });
    if (!cart) return;

    if (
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
  input = { ...input, dish_id: normalizeCatalogId(input.dish_id) };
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

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM carts WHERE user_id = ${user.id} FOR UPDATE`;

    const cart = await tx.cart.findUnique({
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

    await tx.cartItem.update({
      where: {
        cartId_dishId: { cartId: cart.id, dishId: input.dish_id },
      },
      data: {
        quantity: input.quantity,
        unitPrice: dish.price,
      },
    });
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function removeFromCart(user: User, input: { dish_id: string }) {
  input = { ...input, dish_id: normalizeCatalogId(input.dish_id) };
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM carts WHERE user_id = ${user.id} FOR UPDATE`;

    const cart = await tx.cart.findUnique({
      where: { userId: user.id },
      include: { items: true },
    });
    if (!cart) return;

    await tx.cartItem.deleteMany({
      where: { cartId: cart.id, dishId: input.dish_id },
    });

    await tx.$executeRaw`
      UPDATE carts
      SET restaurant_id = NULL, updated_at = NOW()
      WHERE id = ${cart.id}
        AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = ${cart.id})
    `;
  });

  const summary = await viewCart(user);
  emitUserEvent(user.id, 'cart.updated', summary);
  return summary;
}

export async function clearCart(user: User) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM carts WHERE user_id = ${user.id} FOR UPDATE`;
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
