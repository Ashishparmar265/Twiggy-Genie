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
  PRICING_CONSTANTS,
  sanitizeDeliveryInstructions,
  sanitizeUntrustedText,
} from '@twiggy/shared';
import { emitUserEvent } from '../lib/events';
import { viewCart } from './cart.service';
import { wakeOrderSimulator } from './simulator.service';

export interface CartSnapshotItem {
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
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

  const sanitizedInstructions = sanitizeDeliveryInstructions(
    input.delivery_instructions,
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
        deliveryInstructions: sanitizedInstructions,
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
        ? `Total ₹${pricing.totalAmount} exceeds your profile meal budget of ₹${user.budget}. Warn the user and ask whether they want to proceed or pick a lower-priced option; place_order needs budget_confirmed=true if they agree.`
        : null,
    requires_budget_ack: pricing.totalAmount > user.budget,
    user_budget: user.budget,
  };
}

export function doCartSnapshotsMatch(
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
  input: {
    confirmation_id: string;
    high_value_confirmed?: boolean;
    budget_confirmed?: boolean;
  },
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

  // Budget is checked against the user's live profile budget (not the one at preview
  // time), so lowering the budget after a preview still forces a fresh acknowledgement.
  if (confirmation.totalAmount > user.budget && input.budget_confirmed !== true) {
    throw new GuardrailError(
      'BUDGET_CONFIRMATION_REQUIRED',
      `Order total ₹${confirmation.totalAmount} exceeds the user's budget of ₹${user.budget}. Tell the user, and only if they explicitly agree to go over budget call place_order again with budget_confirmed=true.`,
      { totalAmount: confirmation.totalAmount, budget: user.budget },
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
    !doCartSnapshotsMatch(snapshot, liveItems)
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
  wakeOrderSimulator();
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
  const reason =
    sanitizeDeliveryInstructions(input.reason) ?? 'Cancelled by user';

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
