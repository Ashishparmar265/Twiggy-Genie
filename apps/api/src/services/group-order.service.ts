import crypto from 'node:crypto';
import { prisma, type Prisma, type User } from '@twiggy/db';
import {
  calculateEtaMins,
  calculatePricing,
  evaluateDishSafety,
  GuardrailError,
  normalizeCity,
  normalizeSpiceFilter,
  PRICING_CONSTANTS,
  sanitizeDeliveryInstructions,
  sanitizeUntrustedText,
  type SpiceInput,
} from '@twiggy/shared';
import { generateBearerToken, hashToken } from '../lib/auth';
import { emitGroupEvent, emitUserEvent } from '../lib/events';
import {
  doCartSnapshotsMatch,
  formatOrderResponse,
  type CartSnapshotItem,
} from './order.service';
import { wakeOrderSimulator } from './simulator.service';

const GROUP_TTL_MS = 4 * 60 * 60 * 1000;

function generateShareCode(): string {
  const raw = crypto
    .randomBytes(8)
    .toString('base64url')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  return raw.slice(0, 8).padEnd(8, 'X');
}

function allocateProportionalAmount(
  totalAmount: number,
  weights: number[],
): number[] {
  const sumWeights = weights.reduce((a, b) => a + b, 0);
  if (totalAmount <= 0 || sumWeights <= 0) {
    return weights.map(() => 0);
  }
  const exactShares = weights.map((w) => (totalAmount * w) / sumWeights);
  const floors = exactShares.map((s) => Math.floor(s));
  let remainder = totalAmount - floors.reduce((a, b) => a + b, 0);

  const rankedIndices = exactShares
    .map((s, idx) => ({ idx, frac: s - floors[idx]! }))
    .sort((a, b) => b.frac - a.frac || a.idx - b.idx);

  for (let i = 0; i < rankedIndices.length && remainder > 0; i++) {
    floors[rankedIndices[i]!.idx]! += 1;
    remainder -= 1;
  }
  return floors;
}

export function computeGroupBillSplits(
  participants: Array<{ id: string; subtotal: number }>,
  deliveryFee: number,
  taxes: number,
) {
  const weights = participants.map((p) => p.subtotal);
  const deliveryShares = allocateProportionalAmount(deliveryFee, weights);
  const taxShares = allocateProportionalAmount(taxes, weights);

  return participants.map((p, idx) => {
    const shareDelivery = deliveryShares[idx] ?? 0;
    const shareTaxes = taxShares[idx] ?? 0;
    return {
      id: p.id,
      subtotal: p.subtotal,
      shareDeliveryFee: shareDelivery,
      shareTaxes,
      shareTotal: p.subtotal + shareDelivery + shareTaxes,
    };
  });
}

function poolGroupItemsForOrder(
  items: Array<{
    dishId: string;
    quantity: number;
    dish: { name: string; price: number };
  }>,
): CartSnapshotItem[] {
  const byDish = new Map<string, CartSnapshotItem>();
  for (const item of items) {
    const existing = byDish.get(item.dishId);
    if (existing) {
      existing.quantity += item.quantity;
      existing.lineTotal = existing.quantity * existing.unitPrice;
    } else {
      byDish.set(item.dishId, {
        dishId: item.dishId,
        dishName: sanitizeUntrustedText(item.dish.name),
        quantity: item.quantity,
        unitPrice: item.dish.price,
        lineTotal: item.dish.price * item.quantity,
      });
    }
  }
  return [...byDish.values()].sort((a, b) => a.dishId.localeCompare(b.dishId));
}

async function fetchRawGroupOrder(shareCodeOrId: string) {
  const normalized = shareCodeOrId.trim();
  return prisma.groupOrder.findFirst({
    where: {
      OR: [
        { shareCode: { equals: normalized, mode: 'insensitive' } },
        { id: normalized },
      ],
    },
    include: {
      hostUser: true,
      restaurant: true,
      participants: {
        orderBy: [{ isHost: 'desc' }, { joinedAt: 'asc' }],
      },
      items: {
        include: {
          dish: true,
          participant: true,
        },
        orderBy: [{ participantId: 'asc' }, { dishId: 'asc' }],
      },
      order: {
        include: {
          restaurant: {
            select: { id: true, name: true, city: true, cuisine: true },
          },
        },
      },
    },
  });
}

export async function getGroupOrderView(shareCodeOrId: string) {
  const group = await fetchRawGroupOrder(shareCodeOrId);
  if (!group) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Group order "${shareCodeOrId}" was not found.`,
      { shareCode: shareCodeOrId },
      404,
    );
  }

  let effectiveStatus = group.status;
  if (
    (group.status === 'OPEN' || group.status === 'LOCKED') &&
    group.expiresAt <= new Date()
  ) {
    await prisma.groupOrder.update({
      where: { id: group.id },
      data: { status: 'EXPIRED' },
    });
    effectiveStatus = 'EXPIRED';
  }

  const itemViews = group.items.map((item) => ({
    id: item.id,
    participant_id: item.participantId,
    participant_name: sanitizeUntrustedText(item.participant.displayName),
    dish_id: item.dishId,
    name: sanitizeUntrustedText(item.dish.name),
    quantity: item.quantity,
    unit_price: item.dish.price,
    line_total: item.dish.price * item.quantity,
    diet_type: item.dish.dietType,
    is_jain: item.dish.isJain,
    allergens: item.dish.allergens,
    note: item.note,
  }));

  const pricing = calculatePricing(
    itemViews.map((i) => ({ unitPrice: i.unit_price, quantity: i.quantity })),
  );

  const subtotalsByParticipant = new Map<string, number>();
  const countsByParticipant = new Map<string, number>();
  for (const item of itemViews) {
    subtotalsByParticipant.set(
      item.participant_id,
      (subtotalsByParticipant.get(item.participant_id) ?? 0) + item.line_total,
    );
    countsByParticipant.set(
      item.participant_id,
      (countsByParticipant.get(item.participant_id) ?? 0) + item.quantity,
    );
  }

  const splitRows = computeGroupBillSplits(
    group.participants.map((p) => ({
      id: p.id,
      subtotal: subtotalsByParticipant.get(p.id) ?? 0,
    })),
    pricing.deliveryFee,
    pricing.taxes,
  );
  const splitMap = new Map(splitRows.map((s) => [s.id, s]));

  const participantViews = group.participants.map((p) => {
    const split = splitMap.get(p.id)!;
    return {
      id: p.id,
      display_name: sanitizeUntrustedText(p.displayName),
      is_host: p.isHost,
      is_ready: p.isReady,
      item_count: countsByParticipant.get(p.id) ?? 0,
      subtotal: split.subtotal,
      share_delivery_fee: split.shareDeliveryFee,
      share_taxes: split.shareTaxes,
      share_total: split.shareTotal,
    };
  });

  const etaMins =
    group.restaurant && group.items.length > 0
      ? calculateEtaMins(
          Math.max(...group.items.map((i) => i.dish.prepTimeMins)),
          group.hostUser.lat,
          group.hostUser.lng,
          group.restaurant.lat,
          group.restaurant.lng,
        )
      : null;

  const hostSafetyWarnings: string[] = [];
  if (group.restaurant) {
    for (const item of group.items) {
      const check = evaluateDishSafety(
        group.hostUser,
        item.dish,
        group.restaurant,
      );
      if (!check.safe) {
        hostSafetyWarnings.push(
          `${sanitizeUntrustedText(item.participant.displayName)}'s ${sanitizeUntrustedText(item.dish.name)}: ${check.violations.map((v) => v.message).join(' ')}`,
        );
      }
    }
  }

  const hostDisplayName =
    group.hostUser.name?.trim() ||
    group.hostUser.email.split('@')[0] ||
    'Host';

  return {
    id: group.id,
    share_code: group.shareCode,
    share_path: `/group/${group.shareCode}`,
    title: sanitizeUntrustedText(group.title),
    city: group.city,
    status: effectiveStatus,
    expires_at: group.expiresAt.toISOString(),
    host_name: sanitizeUntrustedText(hostDisplayName),
    restaurant: group.restaurant
      ? {
          id: group.restaurant.id,
          name: sanitizeUntrustedText(group.restaurant.name),
          city: group.restaurant.city,
          cuisine: sanitizeUntrustedText(group.restaurant.cuisine),
          is_open: group.restaurant.isOpen,
        }
      : null,
    participants: participantViews,
    items: itemViews,
    subtotal: pricing.subtotal,
    delivery_fee: pricing.deliveryFee,
    taxes: pricing.taxes,
    total_amount: pricing.totalAmount,
    eta_mins: etaMins,
    requires_high_value_ack: pricing.requiresHighValueAck,
    host_safety_warnings: hostSafetyWarnings,
    linked_order: group.order ? formatOrderResponse(group.order) : null,
  };
}

export async function listHostGroupOrders(hostUser: User) {
  const groups = await prisma.groupOrder.findMany({
    where: { hostUserId: hostUser.id },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { shareCode: true },
  });

  const views = [];
  for (const g of groups) {
    views.push(await getGroupOrderView(g.shareCode));
  }
  return views;
}

export async function createGroupOrder(
  hostUser: User,
  input?: { title?: string; restaurant_id?: string },
) {
  const hostCity = normalizeCity(hostUser.city) ?? hostUser.city;

  if (input?.restaurant_id) {
    const rest = await prisma.restaurant.findUnique({
      where: { id: input.restaurant_id },
    });
    if (!rest) {
      throw new GuardrailError(
        'RESTAURANT_NOT_FOUND',
        `Restaurant "${input.restaurant_id}" was not found.`,
        { restaurantId: input.restaurant_id },
        404,
      );
    }
    if (!rest.isOpen) {
      throw new GuardrailError(
        'RESTAURANT_CLOSED',
        `Restaurant "${rest.name}" is currently closed.`,
        { restaurantId: rest.id },
        400,
      );
    }
    const restCity = normalizeCity(rest.city) ?? rest.city;
    if (restCity !== hostCity) {
      throw new GuardrailError(
        'CITY_MISMATCH',
        `Restaurant "${rest.name}" is in ${rest.city}, which does not match your city (${hostUser.city}).`,
        { userCity: hostUser.city, restaurantCity: rest.city },
        400,
      );
    }
  }

  let shareCode = generateShareCode();
  for (let i = 0; i < 5; i++) {
    const clash = await prisma.groupOrder.findUnique({
      where: { shareCode },
      select: { id: true },
    });
    if (!clash) break;
    shareCode = generateShareCode();
  }

  const hostDisplayName =
    hostUser.name?.trim() || hostUser.email.split('@')[0] || 'Host';
  const title =
    sanitizeUntrustedText(input?.title?.trim() || '') ||
    `${hostDisplayName}'s Group Order`;

  const hostParticipantToken = generateBearerToken('twg_live_');

  await prisma.groupOrder.create({
    data: {
      shareCode,
      hostUserId: hostUser.id,
      title,
      city: hostCity,
      restaurantId: input?.restaurant_id ?? null,
      status: 'OPEN',
      expiresAt: new Date(Date.now() + GROUP_TTL_MS),
      participants: {
        create: {
          userId: hostUser.id,
          displayName: hostDisplayName,
          isHost: true,
          participantTokenHash: hashToken(hostParticipantToken),
          isReady: false,
        },
      },
    },
  });

  const view = await getGroupOrderView(shareCode);
  return {
    ...view,
    share_path: `/group/${view.share_code}`,
  };
}

export async function joinGroupOrder(
  shareCode: string,
  input: { display_name: string },
  loggedInUser?: User | null,
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group || group.status !== 'OPEN' || group.expiresAt <= new Date()) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      'Group order was not found or is no longer active.',
      undefined,
      404,
    );
  }

  const cleanName = sanitizeUntrustedText(input.display_name.trim()).slice(0, 50);
  if (!cleanName) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      'Display name is required to join a group order.',
      undefined,
      400,
    );
  }

  // If logged-in host opens the share link, reuse their host participant record
  if (loggedInUser && loggedInUser.id === group.hostUserId) {
    const hostParticipant = group.participants.find((p) => p.isHost);
    const view = await getGroupOrderView(group.shareCode);
    return {
      participant_id: hostParticipant?.id ?? null,
      participant_token: null,
      is_host: true,
      group: view,
    };
  }

  const participantToken = `twg_grp_${crypto.randomBytes(20).toString('base64url')}`;
  const participant = await prisma.groupParticipant.create({
    data: {
      groupOrderId: group.id,
      userId: loggedInUser?.id ?? null,
      displayName: cleanName,
      isHost: false,
      participantTokenHash: hashToken(participantToken),
      isReady: false,
    },
  });

  const view = await getGroupOrderView(group.shareCode);
  emitGroupEvent(group.id, 'group.updated', view);

  return {
    participant_id: participant.id,
    participant_token: participantToken,
    is_host: false,
    group: view,
  };
}

export interface GroupActor {
  group: NonNullable<Awaited<ReturnType<typeof fetchRawGroupOrder>>>;
  participant: {
    id: string;
    displayName: string;
    isHost: boolean;
  };
  hostUser: User | null;
}

export async function resolveGroupActor(
  shareCode: string,
  bearerToken: string | null,
): Promise<GroupActor> {
  if (!bearerToken) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      'Join the group order or provide a valid Bearer token first.',
      undefined,
      401,
    );
  }

  const group = await fetchRawGroupOrder(shareCode);
  if (!group) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Group order "${shareCode}" was not found.`,
      { shareCode },
      404,
    );
  }

  const tokenHash = hashToken(bearerToken);

  // 1. Check scoped group participant token
  const directParticipant = group.participants.find(
    (p) => p.participantTokenHash === tokenHash,
  );
  if (directParticipant) {
    return {
      group,
      participant: {
        id: directParticipant.id,
        displayName: directParticipant.displayName,
        isHost: directParticipant.isHost,
      },
      hostUser: directParticipant.isHost ? group.hostUser : null,
    };
  }

  // Reject cross-group participant token replay strictly with 403 Forbidden
  const otherGroupParticipant = await prisma.groupParticipant.findUnique({
    where: { participantTokenHash: tokenHash },
    select: { id: true, groupOrderId: true },
  });
  if (otherGroupParticipant && otherGroupParticipant.groupOrderId !== group.id) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      'Participant token is scoped to a different group order.',
      undefined,
      403,
    );
  }

  // 2. Check logged-in Twiggy user token (Host or already-joined User)
  const userToken = await prisma.userToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
  const matchedUser =
    userToken && !userToken.revokedAt && userToken.expiresAt > new Date()
      ? userToken.user
      : null;

  if (matchedUser) {
    if (matchedUser.id === group.hostUserId) {
      let hostPart = group.participants.find((p) => p.isHost);
      if (!hostPart) {
        hostPart = await prisma.groupParticipant.create({
          data: {
            groupOrderId: group.id,
            userId: matchedUser.id,
            displayName: matchedUser.name || matchedUser.email.split('@')[0] || 'Host',
            isHost: true,
            participantTokenHash: hashToken(generateBearerToken('twg_live_')),
          },
        });
      }
      return {
        group,
        participant: {
          id: hostPart.id,
          displayName: hostPart.displayName,
          isHost: true,
        },
        hostUser: matchedUser,
      };
    }

    const userPart = group.participants.find((p) => p.userId === matchedUser.id);
    if (userPart) {
      return {
        group,
        participant: {
          id: userPart.id,
          displayName: userPart.displayName,
          isHost: false,
        },
        hostUser: null,
      };
    }
  }

  throw new GuardrailError(
    'ORDER_NOT_FOUND',
    'Invalid or unrecognized group participant token.',
    undefined,
    401,
  );
}

export async function searchGroupRestaurants(
  shareCode: string,
  filters?: { query?: string; cuisine?: string; spice_level?: SpiceInput },
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Group order "${shareCode}" was not found.`,
      { shareCode },
      404,
    );
  }

  const queryLower = filters?.query?.trim().toLowerCase() ?? '';
  const cuisineLower = filters?.cuisine?.trim().toLowerCase() ?? '';
  const spiceRange = normalizeSpiceFilter(filters?.spice_level);

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city: { equals: group.city, mode: 'insensitive' },
      isOpen: true,
      ...(group.restaurantId ? { id: group.restaurantId } : {}),
    },
    include: {
      dishes: {
        where: {
          isAvailable: true,
          ...(spiceRange
            ? { spiceLevel: { gte: spiceRange.min, lte: spiceRange.max } }
            : {}),
        },
        orderBy: [{ rating: 'desc' }, { price: 'asc' }],
      },
    },
    orderBy: { rating: 'desc' },
  });

  const results = [];
  for (const r of restaurants) {
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) {
      continue;
    }
    const matchingDishes = r.dishes.filter((d) => {
      if (!queryLower) return true;
      return (
        r.name.toLowerCase().includes(queryLower) ||
        r.cuisine.toLowerCase().includes(queryLower) ||
        d.name.toLowerCase().includes(queryLower)
      );
    });
    if (matchingDishes.length === 0) continue;

    results.push({
      id: r.id,
      name: sanitizeUntrustedText(r.name),
      city: r.city,
      cuisine: sanitizeUntrustedText(r.cuisine),
      rating: r.rating,
      open_hours: r.openHours,
      dishes: matchingDishes.slice(0, 12).map((d) => ({
        id: d.id,
        name: sanitizeUntrustedText(d.name),
        price: d.price,
        diet_type: d.dietType,
        is_jain: d.isJain,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        prep_time_mins: d.prepTimeMins,
        rating: d.rating,
      })),
    });
  }

  return {
    city: group.city,
    locked_restaurant_id: group.restaurantId,
    restaurants: results.slice(0, 20),
  };
}

export async function getGroupRestaurantMenu(
  shareCode: string,
  restaurantId: string,
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      `Group order "${shareCode}" was not found.`,
      { shareCode },
      404,
    );
  }

  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: {
      dishes: {
        where: { isAvailable: true },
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
  if (!restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Restaurant "${restaurant.name}" is currently closed.`,
      { restaurantId },
      400,
    );
  }
  if ((normalizeCity(restaurant.city) ?? restaurant.city) !== group.city) {
    throw new GuardrailError(
      'CITY_MISMATCH',
      `Restaurant "${restaurant.name}" is in ${restaurant.city}, not ${group.city}.`,
      { groupCity: group.city, restaurantCity: restaurant.city },
      400,
    );
  }

  return {
    restaurant: {
      id: restaurant.id,
      name: sanitizeUntrustedText(restaurant.name),
      city: restaurant.city,
      cuisine: sanitizeUntrustedText(restaurant.cuisine),
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
    },
    dishes: restaurant.dishes.map((d) => ({
      id: d.id,
      name: sanitizeUntrustedText(d.name),
      price: d.price,
      diet_type: d.dietType,
      is_jain: d.isJain,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      prep_time_mins: d.prepTimeMins,
      rating: d.rating,
      is_available: d.isAvailable,
    })),
  };
}

export async function upsertGroupItem(
  actor: GroupActor,
  input: {
    dish_id: string;
    quantity: number;
    mode?: 'add' | 'set';
    replace_restaurant?: boolean;
    note?: string;
  },
) {
  if (actor.group.expiresAt <= new Date()) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      'Group order has expired and cannot be edited.',
      { status: 'EXPIRED' },
      410,
    );
  }
  if (actor.group.status !== 'OPEN') {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Group order is ${actor.group.status} and cannot be edited right now.`,
      { status: actor.group.status },
      409,
    );
  }

  const dish = await prisma.dish.findUnique({
    where: { id: input.dish_id },
    include: { restaurant: true },
  });
  if (!dish || !dish.isAvailable) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      `Dish "${input.dish_id}" is unavailable or not found.`,
      { dishId: input.dish_id },
      404,
    );
  }
  if (!dish.restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Restaurant "${dish.restaurant.name}" is currently closed.`,
      { restaurantId: dish.restaurantId },
      400,
    );
  }
  const restCity = normalizeCity(dish.restaurant.city) ?? dish.restaurant.city;
  if (restCity !== actor.group.city) {
    throw new GuardrailError(
      'CITY_MISMATCH',
      `Restaurant "${dish.restaurant.name}" is in ${dish.restaurant.city}, which does not match this group's city (${actor.group.city}).`,
      { groupCity: actor.group.city, restaurantCity: dish.restaurant.city },
      422,
    );
  }

  const cleanNote = sanitizeDeliveryInstructions(input.note);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const freshGroup = await tx.groupOrder.findUniqueOrThrow({
      where: { id: actor.group.id },
      include: { items: true, restaurant: true },
    });

    if (input.replace_restaurant && actor.participant.isHost) {
      const hostClaim = await tx.groupOrder.updateMany({
        where: {
          id: freshGroup.id,
          status: 'OPEN',
          expiresAt: { gt: now },
        },
        data: {
          restaurantId: dish.restaurantId,
          updatedAt: now,
        },
      });
      if (hostClaim.count !== 1) {
        throw new GuardrailError(
          'ORDER_NOT_CANCELLABLE',
          `Group order is no longer OPEN for editing.`,
          undefined,
          409,
        );
      }
      if (freshGroup.restaurantId !== dish.restaurantId) {
        await tx.groupCartItem.deleteMany({
          where: { groupOrderId: freshGroup.id },
        });
      }
    } else {
      // Atomic conditional update acquires row lock on group_orders so concurrent
      // first-item adds (CON-01) and concurrent checkout (CON-02) serialize cleanly.
      const claimed = await tx.groupOrder.updateMany({
        where: {
          id: freshGroup.id,
          status: 'OPEN',
          expiresAt: { gt: now },
          OR: [{ restaurantId: null }, { restaurantId: dish.restaurantId }],
        },
        data: {
          restaurantId: dish.restaurantId,
          updatedAt: now,
        },
      });

      if (claimed.count !== 1) {
        const latest = await tx.groupOrder.findUniqueOrThrow({
          where: { id: freshGroup.id },
          include: { restaurant: true },
        });
        if (latest.expiresAt <= now) {
          throw new GuardrailError(
            'ORDER_NOT_CANCELLABLE',
            'Group order has expired and cannot be edited.',
            { status: 'EXPIRED' },
            410,
          );
        }
        if (latest.status !== 'OPEN') {
          throw new GuardrailError(
            'ORDER_NOT_CANCELLABLE',
            `Group order is ${latest.status} and cannot be edited right now.`,
            { status: latest.status },
            409,
          );
        }
        throw new GuardrailError(
          'CART_RESTAURANT_CONFLICT',
          `This group order is currently from "${latest.restaurant?.name ?? latest.restaurantId}". All friends must order from the same restaurant.`,
          {
            currentRestaurantId: latest.restaurantId,
            currentRestaurantName: latest.restaurant?.name ?? null,
            requestedRestaurantId: dish.restaurantId,
            requestedRestaurantName: dish.restaurant.name,
          },
          409,
        );
      }
    }

    const existing = await tx.groupCartItem.findUnique({
      where: {
        groupOrderId_participantId_dishId: {
          groupOrderId: freshGroup.id,
          participantId: actor.participant.id,
          dishId: dish.id,
        },
      },
    });
    const nextQty =
      input.mode === 'set'
        ? input.quantity
        : Math.min(50, (existing?.quantity ?? 0) + input.quantity);

    if (existing) {
      await tx.groupCartItem.update({
        where: { id: existing.id },
        data: {
          quantity: nextQty,
          unitPrice: dish.price,
          ...(cleanNote !== null ? { note: cleanNote } : {}),
        },
      });
    } else {
      await tx.groupCartItem.create({
        data: {
          groupOrderId: freshGroup.id,
          participantId: actor.participant.id,
          dishId: dish.id,
          quantity: nextQty,
          unitPrice: dish.price,
          note: cleanNote,
        },
      });
    }
  });

  const view = await getGroupOrderView(actor.group.shareCode);
  emitGroupEvent(actor.group.id, 'group.updated', view);
  return view;
}

export async function updateGroupItemById(
  actor: GroupActor,
  itemId: string,
  quantity: number,
) {
  if (actor.group.expiresAt <= new Date()) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      'Group order has expired and cannot be edited.',
      { status: 'EXPIRED' },
      410,
    );
  }
  if (actor.group.status !== 'OPEN') {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Group order is ${actor.group.status} and cannot be edited.`,
      { status: actor.group.status },
      409,
    );
  }

  const item = await prisma.groupCartItem.findUnique({
    where: { id: itemId },
    include: { dish: { include: { restaurant: true } } },
  });
  if (!item || item.groupOrderId !== actor.group.id) {
    throw new GuardrailError(
      'DISH_UNAVAILABLE',
      'Group cart item was not found.',
      { itemId },
      404,
    );
  }

  if (item.participantId !== actor.participant.id && !actor.participant.isHost) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      'You can only edit or remove items you added.',
      undefined,
      403,
    );
  }

  if (quantity <= 0) {
    await prisma.$transaction(async (tx) => {
      const lockClaim = await tx.groupOrder.updateMany({
        where: {
          id: actor.group.id,
          status: 'OPEN',
          expiresAt: { gt: new Date() },
        },
        data: { updatedAt: new Date() },
      });
      if (lockClaim.count !== 1) {
        throw new GuardrailError(
          'ORDER_NOT_CANCELLABLE',
          'Group order is no longer OPEN for editing.',
          undefined,
          409,
        );
      }
      await tx.groupCartItem.delete({ where: { id: item.id } });
      const remaining = await tx.groupCartItem.count({
        where: { groupOrderId: actor.group.id },
      });
      if (remaining === 0) {
        await tx.groupOrder.update({
          where: { id: actor.group.id },
          data: { restaurantId: null },
        });
      }
    });
  } else {
    if (!item.dish.isAvailable || !item.dish.restaurant.isOpen) {
      throw new GuardrailError(
        'DISH_UNAVAILABLE',
        `Dish "${item.dish.name}" or its restaurant is currently unavailable.`,
      );
    }
    await prisma.$transaction(async (tx) => {
      const lockClaim = await tx.groupOrder.updateMany({
        where: {
          id: actor.group.id,
          status: 'OPEN',
          expiresAt: { gt: new Date() },
        },
        data: { updatedAt: new Date() },
      });
      if (lockClaim.count !== 1) {
        throw new GuardrailError(
          'ORDER_NOT_CANCELLABLE',
          'Group order is no longer OPEN for editing.',
          undefined,
          409,
        );
      }
      await tx.groupCartItem.update({
        where: { id: item.id },
        data: { quantity: Math.min(50, quantity), unitPrice: item.dish.price },
      });
    });
  }

  const view = await getGroupOrderView(actor.group.shareCode);
  emitGroupEvent(actor.group.id, 'group.updated', view);
  return view;
}

export async function toggleParticipantReady(
  actor: GroupActor,
  isReady: boolean,
) {
  await prisma.groupParticipant.update({
    where: { id: actor.participant.id },
    data: { isReady },
  });
  const view = await getGroupOrderView(actor.group.shareCode);
  emitGroupEvent(actor.group.id, 'group.updated', view);
  return view;
}

export async function setGroupLock(
  hostUser: User,
  shareCode: string,
  locked: boolean,
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group || group.hostUserId !== hostUser.id) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      'Group order not found or only the host can lock/unlock it.',
      undefined,
      403,
    );
  }
  if (group.status === 'PLACED' || group.status === 'CANCELLED') {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Cannot change lock state after group order is ${group.status}.`,
      undefined,
      409,
    );
  }
  await prisma.groupOrder.update({
    where: { id: group.id },
    data: { status: locked ? 'LOCKED' : 'OPEN' },
  });

  const view = await getGroupOrderView(group.shareCode);
  emitGroupEvent(group.id, 'group.updated', view);
  return view;
}

export async function previewGroupOrder(
  hostUser: User,
  shareCode: string,
  input: { delivery_instructions?: string },
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group || group.hostUserId !== hostUser.id) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      'Group order not found or only the host can preview checkout.',
      undefined,
      403,
    );
  }
  if (
    (group.status !== 'OPEN' && group.status !== 'LOCKED') ||
    group.expiresAt <= new Date()
  ) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Group order cannot be previewed in status ${group.status}.`,
      { status: group.status },
      409,
    );
  }
  if (!group.restaurant || group.items.length === 0) {
    throw new GuardrailError(
      'CART_EMPTY',
      'Group cart is empty. Wait for friends or add dishes before previewing.',
    );
  }
  if (!group.restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Restaurant "${group.restaurant.name}" is closed.`,
    );
  }
  const restCity =
    normalizeCity(group.restaurant.city) ?? group.restaurant.city;
  const hostCity = normalizeCity(hostUser.city) ?? hostUser.city;
  if (restCity !== hostCity) {
    throw new GuardrailError(
      'CITY_MISMATCH',
      `Restaurant is in ${group.restaurant.city}, which does not match host city (${hostUser.city}).`,
    );
  }

  for (const item of group.items) {
    if (!item.dish.isAvailable) {
      throw new GuardrailError(
        'DISH_UNAVAILABLE',
        `Dish "${item.dish.name}" is no longer available.`,
      );
    }
  }

  const snapshotItems = poolGroupItemsForOrder(group.items);
  const pricing = calculatePricing(snapshotItems);
  const maxPrep = Math.max(...group.items.map((i) => i.dish.prepTimeMins));
  const etaMins = calculateEtaMins(
    maxPrep,
    hostUser.lat,
    hostUser.lng,
    group.restaurant.lat,
    group.restaurant.lng,
  );

  const rawInstructions = [
    `Group Order (${group.shareCode}: ${group.title})`,
    input.delivery_instructions?.trim(),
  ]
    .filter(Boolean)
    .join(' — ');
  const sanitizedInstructions = sanitizeDeliveryInstructions(rawInstructions);
  const expiresAt = new Date(
    Date.now() + PRICING_CONSTANTS.CONFIRMATION_TTL_MS,
  );

  const confirmation = await prisma.$transaction(async (tx) => {
    await tx.orderConfirmation.updateMany({
      where: { userId: hostUser.id, used: false },
      data: { used: true },
    });

    return tx.orderConfirmation.create({
      data: {
        userId: hostUser.id,
        restaurantId: group.restaurant!.id,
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

  const hostSafetyWarnings: string[] = [];
  for (const item of group.items) {
    const check = evaluateDishSafety(hostUser, item.dish, group.restaurant);
    if (!check.safe) {
      hostSafetyWarnings.push(
        `${sanitizeUntrustedText(item.participant.displayName)}'s ${sanitizeUntrustedText(item.dish.name)}: ${check.violations.map((v) => v.message).join(' ')}`,
      );
    }
  }

  return {
    share_code: group.shareCode,
    confirmation_id: confirmation.id,
    expires_at: confirmation.expiresAt.toISOString(),
    restaurant: {
      id: group.restaurant.id,
      name: sanitizeUntrustedText(group.restaurant.name),
      city: group.restaurant.city,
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
      ? `Group order total ₹${pricing.totalAmount} exceeds ₹${PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD}. Obtain explicit confirmation before calling place_group_order with high_value_confirmed=true.`
      : null,
    // Pooled group totals are split across friends, so the host's personal
    // meal budget is not enforced here (the ₹2,000 gate still applies).
    exceeds_budget: false,
    budget_warning: false,
    budget_warning_message: null,
    requires_budget_ack: false,
    user_budget: hostUser.budget,
    host_safety_warnings: hostSafetyWarnings,
    host_safety_warning_message:
      hostSafetyWarnings.length > 0
        ? `Heads-up: ${hostSafetyWarnings.length} item(s) in this group order conflict with your personal diet/allergen profile (${hostSafetyWarnings.join(' | ')}).`
        : null,
  };
}

export async function placeGroupOrder(
  hostUser: User,
  shareCode: string,
  input: { confirmation_id: string; high_value_confirmed?: boolean },
) {
  const group = await fetchRawGroupOrder(shareCode);
  if (!group || group.hostUserId !== hostUser.id) {
    throw new GuardrailError(
      'ORDER_NOT_FOUND',
      'Group order not found or only the host can place it.',
      undefined,
      403,
    );
  }
  if (group.status !== 'OPEN' && group.status !== 'LOCKED') {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Group order is already ${group.status}.`,
      { status: group.status },
      409,
    );
  }

  const confirmation = await prisma.orderConfirmation.findUnique({
    where: { id: input.confirmation_id },
  });
  if (!confirmation || confirmation.userId !== hostUser.id) {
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
      'Order confirmation already used or superseded. Call preview again.',
      undefined,
      409,
    );
  }
  const now = new Date();
  if (confirmation.expiresAt <= now) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'Order confirmation expired (5-minute TTL). Call preview again.',
      undefined,
      400,
    );
  }
  if (confirmation.requiresHighValueAck && input.high_value_confirmed !== true) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Group total ₹${confirmation.totalAmount} exceeds ₹${PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD}. Explicit high_value_confirmed=true is required.`,
      {
        totalAmount: confirmation.totalAmount,
        threshold: PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD,
      },
      400,
    );
  }

  if (!group.restaurant || group.items.length === 0) {
    throw new GuardrailError('CART_EMPTY', 'Group cart is empty.');
  }
  if (!group.restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `Restaurant "${group.restaurant.name}" is currently closed.`,
    );
  }

  const pooledLive = poolGroupItemsForOrder(group.items);
  const snapshot = confirmation.cartSnapshot as unknown as CartSnapshotItem[];
  if (
    group.restaurantId !== confirmation.restaurantId ||
    !doCartSnapshotsMatch(
      snapshot,
      pooledLive.map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
    )
  ) {
    throw new GuardrailError(
      'CART_MODIFIED',
      'Friends edited the group cart after preview. Refresh preview before placing.',
      undefined,
      409,
    );
  }

  for (const item of group.items) {
    if (!item.dish.isAvailable) {
      throw new GuardrailError(
        'DISH_UNAVAILABLE',
        `Dish "${item.dish.name}" is unavailable.`,
      );
    }
  }

  const maxPrep = Math.max(...group.items.map((i) => i.dish.prepTimeMins));
  const etaMins = calculateEtaMins(
    maxPrep,
    hostUser.lat,
    hostUser.lng,
    group.restaurant.lat,
    group.restaurant.lng,
  );

  const createdOrder = await prisma.$transaction(async (tx) => {
    // 1. Atomically lock group_orders row BEFORE verifying items & claiming confirmation.
    // This serializes concurrent checkout vs item mutations (CON-02) and prevents double-submit (CON-03).
    const groupLock = await tx.groupOrder.updateMany({
      where: {
        id: group.id,
        status: { in: ['OPEN', 'LOCKED'] },
        expiresAt: { gt: now },
      },
      data: {
        status: 'LOCKED',
        updatedAt: now,
      },
    });

    if (groupLock.count !== 1) {
      const latest = await tx.groupOrder.findUnique({ where: { id: group.id } });
      if (latest && latest.expiresAt <= now) {
        throw new GuardrailError(
          'ORDER_NOT_CANCELLABLE',
          'Group order has expired.',
          { status: 'EXPIRED' },
          410,
        );
      }
      throw new GuardrailError(
        'ORDER_NOT_CANCELLABLE',
        `Group order is already ${latest?.status ?? 'PLACED'}.`,
        { status: latest?.status ?? 'PLACED' },
        409,
      );
    }

    // 2. Re-verify live group items under the row lock
    const lockedItems = await tx.groupCartItem.findMany({
      where: { groupOrderId: group.id },
      include: { dish: true },
    });
    const freshPooled = poolGroupItemsForOrder(lockedItems);
    if (
      !doCartSnapshotsMatch(
        snapshot,
        freshPooled.map((i) => ({
          dishId: i.dishId,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
        })),
      )
    ) {
      throw new GuardrailError(
        'CART_MODIFIED',
        'Friends edited the group cart during checkout. Refresh preview before placing.',
        undefined,
        409,
      );
    }

    const claimed = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: hostUser.id,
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
        userId: hostUser.id,
        restaurantId: group.restaurant!.id,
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

    await tx.groupOrder.update({
      where: { id: group.id },
      data: {
        status: 'PLACED',
        orderId: order.id,
      },
    });

    return order;
  });

  const orderPayload = formatOrderResponse(createdOrder);
  const updatedGroup = await getGroupOrderView(group.shareCode);

  emitUserEvent(hostUser.id, 'order.updated', orderPayload);
  emitGroupEvent(group.id, 'group.updated', updatedGroup);
  emitGroupEvent(group.id, 'order.updated', orderPayload);
  wakeOrderSimulator();

  return {
    order: orderPayload,
    group: updatedGroup,
  };
}
