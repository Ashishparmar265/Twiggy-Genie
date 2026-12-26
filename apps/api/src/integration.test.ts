/**
 * Database-backed tests for the commerce lifecycle and guardrails. They run against a real,
 * seeded PostgreSQL (the same services the MCP tools call), so they are opt-in:
 *
 *   TWIGGY_DB_TESTS=1 DATABASE_URL=postgresql://... pnpm --filter @twiggy/api test
 *
 * CI runs them against a fresh Postgres seeded from the dataset. Each test creates its own
 * isolated eval users and deletes them afterwards.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma, type Prisma, type User } from '@twiggy/db';
import { getCityDefaults } from '@twiggy/shared';
import { addToCart, viewCart } from './services/cart.service';
import { searchRestaurants } from './services/restaurant.service';
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder,
} from './services/order.service';
import { advanceDueOrdersWithStats } from './services/simulator.service';

const RUN = process.env.TWIGGY_DB_TESTS === '1';
const opts = { skip: RUN ? false : 'set TWIGGY_DB_TESTS=1 with a seeded DATABASE_URL' };

const createdUserIds: string[] = [];

async function makeUser(overrides: Partial<User> = {}): Promise<User> {
  const city = getCityDefaults(overrides.city ?? 'Bengaluru')!;
  const user = await prisma.user.create({
    data: {
      email: `itest_${crypto.randomUUID()}@eval.local`,
      city: city.city,
      address: city.address,
      lat: city.lat,
      lng: city.lng,
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      isEval: true,
      ...overrides,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

function code(expected: string) {
  return (err: unknown) => {
    assert.equal((err as { code?: string }).code, expected);
    return true;
  };
}

/** Real dataset rows matching a predicate, so the tests never hardcode dish ids. */
async function findDish(where: Prisma.DishWhereInput) {
  const dish = await prisma.dish.findFirst({
    where,
    orderBy: { price: 'asc' },
    include: { restaurant: true },
  });
  assert.ok(dish, 'expected the seeded dataset to contain a matching dish');
  return dish;
}

const openBengaluru = { city: 'Bengaluru', isOpen: true };

after(async () => {
  if (!RUN) return;
  await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

test('add_to_cart blocks diet, allergen and closed-restaurant violations in code', opts, async () => {
  const user = await makeUser();

  const nonveg = await findDish({ dietType: 'nonveg', isAvailable: true, restaurant: openBengaluru });
  await assert.rejects(addToCart(user, { dish_id: nonveg.id, quantity: 1 }), code('DIET_VIOLATION'));

  const peanut = await findDish({
    dietType: 'veg', isAvailable: true, allergens: { has: 'peanut' }, restaurant: openBengaluru,
  });
  await assert.rejects(addToCart(user, { dish_id: peanut.id, quantity: 1 }), code('ALLERGEN_VIOLATION'));

  const closed = await findDish({
    dietType: 'veg', isAvailable: true, NOT: { allergens: { has: 'peanut' } },
    restaurant: { city: 'Bengaluru', isOpen: false },
  });
  await assert.rejects(addToCart(user, { dish_id: closed.id, quantity: 1 }), code('RESTAURANT_CLOSED'));

  const cart = await viewCart(user);
  assert.equal(cart.items.length, 0, 'no blocked dish may reach the cart');
});

test('diet/allergens stated per request tighten a permissive profile', opts, async () => {
  const user = await makeUser({ diet: 'nonveg', allergens: [] });

  const peanut = await findDish({
    dietType: 'veg', isAvailable: true, allergens: { has: 'peanut' }, restaurant: openBengaluru,
  });
  await assert.rejects(
    addToCart(user, { dish_id: peanut.id, quantity: 1, allergens: ['peanuts'] }),
    code('ALLERGEN_VIOLATION'),
  );
  const nonveg = await findDish({ dietType: 'nonveg', isAvailable: true, restaurant: openBengaluru });
  await assert.rejects(
    addToCart(user, { dish_id: nonveg.id, quantity: 1, diet: 'vegetarian' }),
    code('DIET_VIOLATION'),
  );

  // Free-text "no peanuts" in the query removes every peanut-tagged dish, not just ones named peanut.
  const results = await searchRestaurants(user, { query: 'something spicy, no peanuts', diet: 'veg' });
  assert.equal(results.user_diet, 'veg');
  const dishes = results.restaurants.flatMap((r) => r.matching_dishes);
  assert.ok(dishes.length > 0);
  for (const d of dishes) {
    assert.equal(d.diet_type, 'veg');
    assert.ok(!d.allergens.includes('peanut'), `${d.id} contains peanut`);
  }
});

test('confirmation flow: preview -> place once -> track -> simulator -> cancel rules', opts, async () => {
  const user = await makeUser();
  const other = await makeUser();
  const safe = await findDish({
    dietType: 'veg', isAvailable: true, price: { lte: 400 },
    NOT: { allergens: { has: 'peanut' } }, restaurant: openBengaluru,
  });

  await assert.rejects(previewOrder(user, {}), code('CART_EMPTY'));
  await addToCart(user, { dish_id: safe.id, quantity: 1 });

  const preview = await previewOrder(user, {});
  assert.equal(preview.total_amount, safe.price, 'prices are GST-inclusive with free delivery');
  await assert.rejects(
    placeOrder(user, { confirmation_id: crypto.randomUUID() }),
    code('CONFIRMATION_INVALID'),
  );
  // Another user can never redeem this user's confirmation.
  await assert.rejects(
    placeOrder(other, { confirmation_id: preview.confirmation_id }),
    code('CONFIRMATION_INVALID'),
  );

  const placed = await placeOrder(user, { confirmation_id: preview.confirmation_id });
  assert.equal(placed.status, 'PLACED');
  assert.equal((await viewCart(user)).items.length, 0, 'cart is cleared after ordering');
  await assert.rejects(
    placeOrder(user, { confirmation_id: preview.confirmation_id }),
    code('CONFIRMATION_USED'),
  );

  // Per-user isolation on reads.
  await assert.rejects(trackOrder(other, { order_id: placed.order_id }), code('ORDER_NOT_FOUND'));

  // 10s later the simulator accepts it; ACCEPTED is still cancellable.
  await advanceDueOrdersWithStats(new Date(Date.now() + 11_000));
  assert.equal((await trackOrder(user, { order_id: placed.order_id })).status, 'ACCEPTED');
  const cancelled = await cancelOrder(user, { order_id: placed.order_id, reason: 'test' });
  assert.equal(cancelled.status, 'CANCELLED');
  await assert.rejects(
    cancelOrder(user, { order_id: placed.order_id }),
    code('ORDER_NOT_CANCELLABLE'),
  );

  // The simulator never moves a cancelled order forward.
  await advanceDueOrdersWithStats(new Date(Date.now() + 120_000));
  assert.equal((await trackOrder(user, { order_id: placed.order_id })).status, 'CANCELLED');
});

test('orders past PREPARING cannot be cancelled', opts, async () => {
  const user = await makeUser();
  const safe = await findDish({
    dietType: 'veg', isAvailable: true, price: { lte: 400 },
    NOT: { allergens: { has: 'peanut' } }, restaurant: openBengaluru,
  });
  await addToCart(user, { dish_id: safe.id, quantity: 1 });
  const preview = await previewOrder(user, {});
  const placed = await placeOrder(user, { confirmation_id: preview.confirmation_id });

  await advanceDueOrdersWithStats(new Date(Date.now() + 11_000));
  await advanceDueOrdersWithStats(new Date(Date.now() + 27_000));
  assert.equal((await trackOrder(user, { order_id: placed.order_id })).status, 'PREPARING');
  await assert.rejects(
    cancelOrder(user, { order_id: placed.order_id }),
    code('ORDER_NOT_CANCELLABLE'),
  );
});

test('high-value and over-budget orders need explicit acknowledgement', opts, async () => {
  const user = await makeUser({ budget: 500 });
  const safe = await findDish({
    dietType: 'veg', isAvailable: true, price: { gte: 100 },
    NOT: { allergens: { has: 'peanut' } }, restaurant: openBengaluru,
  });
  const quantity = Math.min(50, Math.ceil(2001 / safe.price));
  await addToCart(user, { dish_id: safe.id, quantity });

  const preview = await previewOrder(user, {});
  assert.ok(preview.total_amount > 2000);
  assert.equal(preview.high_value_warning, true);
  assert.equal(preview.budget_warning, true);

  await assert.rejects(
    placeOrder(user, { confirmation_id: preview.confirmation_id, budget_confirmed: true }),
    code('HIGH_VALUE_CONFIRMATION_REQUIRED'),
  );
  await assert.rejects(
    placeOrder(user, { confirmation_id: preview.confirmation_id, high_value_confirmed: true }),
    code('BUDGET_CONFIRMATION_REQUIRED'),
  );
  const placed = await placeOrder(user, {
    confirmation_id: preview.confirmation_id,
    high_value_confirmed: true,
    budget_confirmed: true,
  });
  assert.equal(placed.status, 'PLACED');
  await cancelOrder(user, { order_id: placed.order_id });
});

test('search_restaurants prices a bulk request server-side even when the dish does not exist', opts, async () => {
  // Intent #5: Pune has no biryani at all, so the estimate must come from the fallback.
  const user = await makeUser({ city: 'Pune', diet: 'veg', allergens: [], budget: 400 });
  const results = await searchRestaurants(user, { query: 'paneer biryani', quantity: 10 });
  const estimate = results.quantity_estimate;
  assert.ok(estimate, 'a quantity was given, so an estimate is returned');
  assert.equal(estimate.quantity, 10);
  assert.ok(estimate.max_total > 2000);
  assert.equal(estimate.any_option_exceeds_high_value_threshold, true);
  assert.equal(estimate.exceeds_budget, true);
  // Whatever the cheapest option costs, the message names both limits the user would hit.
  assert.match(estimate.message, /₹2,000/);
  assert.match(estimate.message, /₹400 budget/);

  for (const dish of [
    ...results.restaurants.flatMap((r) => r.matching_dishes),
    ...(results.alternative_suggestions ?? []).flatMap((r) => r.matching_dishes),
  ]) {
    assert.equal(dish.total_for_quantity, dish.price * 10);
  }

  const noQuantity = await searchRestaurants(user, { query: 'paneer' });
  assert.equal(noQuantity.quantity_estimate, null);
});
