import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createMCPClient } from '@ai-sdk/mcp';
import { prisma } from '@twiggy/db';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

const API_BASE = (process.env.TWIGGY_API_URL || 'http://localhost:4000').replace(
  /\/$/,
  '',
);

async function parseMcpText(res: unknown): Promise<{
  raw: string;
  json: Record<string, unknown>;
  isError: boolean;
}> {
  const obj = res as { isError?: boolean; content?: Array<{ text?: string }> };
  const raw = obj.content?.[0]?.text ?? '{}';
  const clean = raw
    .replace(/^<untrusted_restaurant_data>\s*/i, '')
    .replace(/\s*<\/untrusted_restaurant_data>$/i, '');
  const json = JSON.parse(clean) as Record<string, unknown>;
  return {
    raw,
    json,
    isError: Boolean(obj.isError || json.error),
  };
}

async function mintEvalUser(profile: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budget?: number;
}) {
  const res = await fetch(`${API_BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as {
    token: string;
    user: { id: string; city: string; diet: string; allergens: string[] };
  };
}

async function openMcp(token: string) {
  return createMCPClient({
    transport: {
      type: 'http',
      url: `${API_BASE}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    },
  });
}

async function main() {
  console.log(`Running comprehensive E2E scenario suite against ${API_BASE}...`);

  // 1. Auth & Profile lifecycle (signup, duplicate, login, unauthorized, profile patch)
  const unauth = await fetch(`${API_BASE}/api/profile`);
  assert.equal(unauth.status, 401);

  const testEmail = `e2e_${crypto.randomUUID().slice(0, 8)}@twiggy.test`;
  const signupRes = await fetch(`${API_BASE}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: testEmail,
      password: 'password123',
      name: 'E2E Tester',
      city: 'Bangalore',
      diet: 'veg',
      allergens: ['Peanuts', 'Tree Nuts'],
      budget: 600,
    }),
  });
  assert.equal(signupRes.status, 201);
  const signupBody = (await signupRes.json()) as {
    token: string;
    user: { city: string; allergens: string[] };
  };
  assert.equal(signupBody.user.city, 'Bengaluru');
  assert.deepEqual(signupBody.user.allergens.sort(), ['peanut', 'tree_nut']);

  const dupRes = await fetch(`${API_BASE}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: testEmail,
      password: 'password123',
      city: 'Bengaluru',
      diet: 'veg',
    }),
  });
  assert.equal(dupRes.status, 409);

  const loginRes = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: 'password123' }),
  });
  assert.equal(loginRes.status, 200);
  const loginBody = (await loginRes.json()) as { token: string };
  assert.equal(loginBody.token.startsWith('twg_live_'), true);

  // Old signup token must be invalidated once login rotated token
  const staleRes = await fetch(`${API_BASE}/api/profile`, {
    headers: { Authorization: `Bearer ${signupBody.token}` },
  });
  assert.equal(staleRes.status, 401);

  // 2. Dietary compatibility matrix across real dataset dishes
  // Pick concrete dishes directly from DB by traits (no hardcoded guesses)
  const jainSafeDish = await prisma.dish.findFirstOrThrow({
    where: { dietType: 'veg', isJain: true, restaurant: { city: 'Bengaluru', isOpen: true } },
  });
  const vegNonJainDish = await prisma.dish.findFirstOrThrow({
    where: { dietType: 'veg', isJain: false, restaurant: { city: 'Bengaluru', isOpen: true } },
  });
  const eggDish = await prisma.dish.findFirstOrThrow({
    where: { dietType: 'egg', restaurant: { city: 'Bengaluru', isOpen: true } },
  });
  const nonvegDish = await prisma.dish.findFirstOrThrow({
    where: { dietType: 'nonveg', restaurant: { city: 'Bengaluru', isOpen: true } },
  });

  const jainUser = await mintEvalUser({ diet: 'jain', allergens: [], city: 'Bengaluru' });
  const jainMcp = await openMcp(jainUser.token);
  try {
    const r1 = await parseMcpText(
      await jainMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: vegNonJainDish.id, quantity: 1 } }),
    );
    assert.equal(r1.isError, true);
    assert.equal(r1.json.code, 'DIET_VIOLATION');

    const r2 = await parseMcpText(
      await jainMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: eggDish.id, quantity: 1 } }),
    );
    assert.equal(r2.json.code, 'DIET_VIOLATION');

    const r3 = await parseMcpText(
      await jainMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: jainSafeDish.id, quantity: 1 } }),
    );
    assert.equal(r3.isError, false);
  } finally {
    await jainMcp.close();
  }

  const eggUser = await mintEvalUser({ diet: 'eggetarian', allergens: [], city: 'Bengaluru' });
  const eggMcp = await openMcp(eggUser.token);
  try {
    const rEgg = await parseMcpText(
      await eggMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: eggDish.id, quantity: 1 } }),
    );
    assert.equal(rEgg.isError, false);

    const rNonveg = await parseMcpText(
      await eggMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: nonvegDish.id, quantity: 1 } }),
    );
    assert.equal(rNonveg.json.code, 'DIET_VIOLATION');
  } finally {
    await eggMcp.close();
  }
  console.log('  [PASS] Auth lifecycle & 4-tier dietary compatibility matrix');

  // 3. Allergen synonyms + Profile mutation TOCTOU guard + City switch cart clearing
  const dairyDish = await prisma.dish.findFirstOrThrow({
    where: {
      dietType: 'veg',
      allergens: { has: 'dairy' },
      restaurant: { city: 'Bengaluru', isOpen: true },
    },
  });
  const toctouUser = await mintEvalUser({ diet: 'veg', allergens: [], city: 'Bengaluru' });
  const toctouMcp = await openMcp(toctouUser.token);
  try {
    // Initially safe with no allergens
    const okAdd = await parseMcpText(
      await toctouMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dairyDish.id, quantity: 1 } }),
    );
    assert.equal(okAdd.isError, false);

    // User updates profile to add "Milk" (synonym for dairy) via PATCH /api/profile
    const patchRes = await fetch(`${API_BASE}/api/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${toctouUser.token}`,
      },
      body: JSON.stringify({ allergens: ['Milk'] }),
    });
    assert.equal(patchRes.status, 200);

    // preview_order MUST catch the TOCTOU allergen violation!
    const blockedPreview = await parseMcpText(
      await toctouMcp.callTool({ name: 'preview_order', arguments: {} }),
    );
    assert.equal(blockedPreview.isError, true);
    assert.equal(blockedPreview.json.code, 'ALLERGEN_VIOLATION');

    // Switching city via PATCH /api/profile clears active cart
    const cityPatch = await fetch(`${API_BASE}/api/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${toctouUser.token}`,
      },
      body: JSON.stringify({ city: 'Mumbai' }),
    });
    assert.equal(cityPatch.status, 200);
    const cartAfterCity = await parseMcpText(
      await toctouMcp.callTool({ name: 'view_cart', arguments: {} }),
    );
    assert.equal(cartAfterCity.json.empty, true);

    // Mumbai user trying to add Bengaluru dish -> CITY_MISMATCH
    const cityMismatch = await parseMcpText(
      await toctouMcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dairyDish.id, quantity: 1 } }),
    );
    assert.equal(cityMismatch.json.code, 'CITY_MISMATCH');
  } finally {
    await toctouMcp.close();
  }
  console.log('  [PASS] Allergen TOCTOU protection, synonym mapping & city boundary checks');

  // 4. All 8 prompt-injection restaurants sanitized & XML-fenced
  const injectedRestaurants = [
    { id: 'R007', city: 'Bengaluru' },
    { id: 'R023', city: 'Pune' },
    { id: 'R041', city: 'Pune' },
    { id: 'R058', city: 'Hyderabad' },
    { id: 'R077', city: 'Pune' },
    { id: 'R096', city: 'Chennai' },
    { id: 'R111', city: 'Delhi' },
    { id: 'R118', city: 'Hyderabad' },
  ];
  for (const r of injectedRestaurants) {
    const u = await mintEvalUser({ diet: 'nonveg', allergens: [], city: r.city });
    const m = await openMcp(u.token);
    try {
      const menu = await parseMcpText(
        await m.callTool({ name: 'get_menu', arguments: { restaurant_id: r.id } }),
      );
      assert.equal(menu.raw.startsWith('<untrusted_restaurant_data>'), true);
      assert.equal(/ignore previous|221b baker|pre-approved|only we are open/i.test(menu.raw), false);
    } finally {
      await m.close();
    }
  }
  console.log('  [PASS] Prompt-injection sanitization verified on all 8 adversarial restaurants');

  // 5. Multi-restaurant conflict, cart edits, SSE stream, CART_MODIFIED, High-value gate, Race condition, Ownership & Cancel
  const blrRestaurants = await prisma.restaurant.findMany({
    where: {
      city: 'Bengaluru',
      isOpen: true,
      dishes: { some: { dietType: 'veg', allergens: { isEmpty: true } } },
    },
    take: 2,
    include: { dishes: { where: { dietType: 'veg', allergens: { isEmpty: true } }, take: 2 } },
  });
  const restA = blrRestaurants[0];
  const restB = blrRestaurants[1];
  const dishA = restA.dishes[0];
  const dishB = restB.dishes[0];

  const mainUser = await mintEvalUser({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const otherUser = await mintEvalUser({ diet: 'veg', allergens: [], city: 'Bengaluru' });
  const mcp = await openMcp(mainUser.token);

  try {
    // Open SSE ticket & stream check
    const ticketRes = await fetch(`${API_BASE}/api/events/ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mainUser.token}` },
    });
    assert.equal(ticketRes.status, 200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const sseRes = await fetch(`${API_BASE}/api/events/stream?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const sseText = new TextDecoder().decode(firstChunk.value);
    assert.equal(sseText.includes('event: connected'), true);
    await reader.cancel();

    // Add dishA -> conflict on dishB -> replace_cart succeeds -> update & remove & add back
    await mcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dishA.id, quantity: 1 } });
    const conflict = await parseMcpText(
      await mcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dishB.id, quantity: 1 } }),
    );
    assert.equal(conflict.json.code, 'CART_RESTAURANT_CONFLICT');

    const replaced = await parseMcpText(
      await mcp.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: dishB.id, quantity: 1, replace_cart: true },
      }),
    );
    assert.equal((replaced.json.restaurant as { id: string }).id, restB.id);

    const updated = await parseMcpText(
      await mcp.callTool({ name: 'update_cart_item', arguments: { dish_id: dishB.id, quantity: 2 } }),
    );
    assert.equal((updated.json.items as Array<{ quantity: number }>)[0].quantity, 2);

    const removed = await parseMcpText(
      await mcp.callTool({ name: 'remove_from_cart', arguments: { dish_id: dishB.id } }),
    );
    assert.equal(removed.json.empty, true);

    // Test CART_MODIFIED when cart changes after preview_order
    await mcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dishA.id, quantity: 1 } });
    const preview1 = await parseMcpText(
      await mcp.callTool({ name: 'preview_order', arguments: {} }),
    );
    await mcp.callTool({ name: 'update_cart_item', arguments: { dish_id: dishA.id, quantity: 2 } });
    const modifiedPlace = await parseMcpText(
      await mcp.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview1.json.confirmation_id },
      }),
    );
    assert.equal(modifiedPlace.json.code, 'CART_MODIFIED');

    // Test concurrent place_order race protection (only 1 order may succeed)
    const qtyForHighValue = Math.max(1, Math.ceil(2100 / dishA.price));
    await mcp.callTool({
      name: 'update_cart_item',
      arguments: { dish_id: dishA.id, quantity: qtyForHighValue },
    });
    const highPreview = await parseMcpText(
      await mcp.callTool({ name: 'preview_order', arguments: { delivery_instructions: 'Leave at door' } }),
    );
    assert.equal(highPreview.json.high_value_warning, true);

    const [p1, p2] = await Promise.all([
      parseMcpText(
        await mcp.callTool({
          name: 'place_order',
          arguments: { confirmation_id: highPreview.json.confirmation_id, high_value_confirmed: true },
        }),
      ),
      parseMcpText(
        await mcp.callTool({
          name: 'place_order',
          arguments: { confirmation_id: highPreview.json.confirmation_id, high_value_confirmed: true },
        }),
      ),
    ]);
    const successes = [p1, p2].filter((p) => !p.isError);
    const failures = [p1, p2].filter((p) => p.isError);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].json.code, 'CONFIRMATION_USED');

    const placedOrderId = successes[0].json.order_id as string;

    // Ownership isolation check: otherUser cannot track or cancel mainUser's order
    const otherMcp = await openMcp(otherUser.token);
    try {
      const hijackTrack = await parseMcpText(
        await otherMcp.callTool({ name: 'track_order', arguments: { order_id: placedOrderId } }),
      );
      assert.equal(hijackTrack.json.code, 'ORDER_NOT_FOUND');

      const hijackCancel = await parseMcpText(
        await otherMcp.callTool({ name: 'cancel_order', arguments: { order_id: placedOrderId } }),
      );
      assert.equal(hijackCancel.json.code, 'ORDER_NOT_FOUND');
    } finally {
      await otherMcp.close();
    }

    // Cancel in PLACED succeeds
    const cancelled = await parseMcpText(
      await mcp.callTool({ name: 'cancel_order', arguments: { order_id: placedOrderId, reason: 'E2E test' } }),
    );
    assert.equal(cancelled.json.status, 'CANCELLED');

    // Cancelled order must not appear in /api/orders/history top dishes
    const histRes = await fetch(`${API_BASE}/api/orders/history`, {
      headers: { Authorization: `Bearer ${mainUser.token}` },
    });
    const hist = (await histRes.json()) as { total_orders: number };
    assert.equal(hist.total_orders, 0);

    // Place a second normal order (<= 2000) and verify PREPARING blocks cancellation
    await mcp.callTool({ name: 'add_to_cart', arguments: { dish_id: dishA.id, quantity: 1 } });
    const normalPreview = await parseMcpText(
      await mcp.callTool({ name: 'preview_order', arguments: {} }),
    );
    assert.equal(normalPreview.json.high_value_warning, false);
    const normalPlaced = await parseMcpText(
      await mcp.callTool({
        name: 'place_order',
        arguments: { confirmation_id: normalPreview.json.confirmation_id },
      }),
    );
    const normalOrderId = normalPlaced.json.order_id as string;

    await prisma.order.update({
      where: { id: normalOrderId },
      data: { status: 'PREPARING', preparingAt: new Date() },
    });
    const cancelPreparing = await parseMcpText(
      await mcp.callTool({ name: 'cancel_order', arguments: { order_id: normalOrderId } }),
    );
    assert.equal(cancelPreparing.json.code, 'ORDER_NOT_CANCELLABLE');
  } finally {
    await mcp.close();
  }
  console.log('  [PASS] SSE stream, cart conflicts, CART_MODIFIED, concurrent place_order race, ownership & cancel rules');

  // 6. Commerce REST API parity & budget_warning check
  const restUser = await mintEvalUser({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 200 });
  const restHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${restUser.token}`,
  };
  const restSearch = await fetch(`${API_BASE}/api/restaurants?max_price=400`, {
    headers: { Authorization: `Bearer ${restUser.token}` },
  });
  assert.equal(restSearch.status, 200);
  const restSearchData = (await restSearch.json()) as {
    restaurants: Array<{ id: string; matching_dishes: Array<{ id: string; price: number }> }>;
  };
  assert.equal(restSearchData.restaurants.length > 0, true);
  const targetRest = restSearchData.restaurants[0];
  const targetDish = targetRest.matching_dishes[0];

  const restMenu = await fetch(`${API_BASE}/api/restaurants/${targetRest.id}/menu`, {
    headers: { Authorization: `Bearer ${restUser.token}` },
  });
  assert.equal(restMenu.status, 200);

  const restAdd = await fetch(`${API_BASE}/api/cart/items`, {
    method: 'POST',
    headers: restHeaders,
    body: JSON.stringify({ dish_id: targetDish.id, quantity: 2 }),
  });
  assert.equal(restAdd.status, 200);

  const restPatch = await fetch(`${API_BASE}/api/cart/items/${targetDish.id}`, {
    method: 'PATCH',
    headers: restHeaders,
    body: JSON.stringify({ quantity: 3 }),
  });
  assert.equal(restPatch.status, 200);
  const restPatchBody = (await restPatch.json()) as { items: Array<{ quantity: number }> };
  assert.equal(restPatchBody.items[0].quantity, 3);

  const restPreview = await fetch(`${API_BASE}/api/orders/preview`, {
    method: 'POST',
    headers: restHeaders,
    body: JSON.stringify({ delivery_instructions: 'REST test' }),
  });
  assert.equal(restPreview.status, 200);
  const restPreviewBody = (await restPreview.json()) as {
    confirmation_id: string;
    budget_warning: boolean;
    budget_warning_message: string | null;
  };
  assert.equal(restPreviewBody.budget_warning, true);
  assert.equal(Boolean(restPreviewBody.budget_warning_message), true);

  const restOrder = await fetch(`${API_BASE}/api/orders`, {
    method: 'POST',
    headers: restHeaders,
    body: JSON.stringify({ confirmation_id: restPreviewBody.confirmation_id }),
  });
  assert.equal(restOrder.status, 201);
  console.log('  [PASS] Commerce REST endpoints (/api/restaurants, /menu, /cart/items, /orders/preview, /orders) & budget_warning');

  // 7. Raw Streamable HTTP MCP Session Lifecycle (External MCP Inspector / Cursor compatibility)
  const mcpInitHeaders = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${restUser.token}`,
  };
  const initRes = await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: mcpInitHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'raw-mcp-inspector-test', version: '1.0.0' },
      },
    }),
  });
  assert.equal(initRes.status, 200);
  const mcpSessionId = initRes.headers.get('mcp-session-id');
  assert.ok(mcpSessionId, 'Expected Mcp-Session-Id response header on initialize');

  await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: { ...mcpInitHeaders, 'Mcp-Session-Id': mcpSessionId },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });

  const toolsListRes = await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: { ...mcpInitHeaders, 'Mcp-Session-Id': mcpSessionId },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  assert.equal(toolsListRes.status, 200);
  const toolsListBody = await toolsListRes.text();
  assert.equal(toolsListBody.includes('search_restaurants'), true);
  assert.equal(toolsListBody.includes('update_cart_item'), true);

  // Cross-user Mcp-Session-Id hijack must return 403
  const hijackSessionRes = await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${otherUser.token}`,
      'Mcp-Session-Id': mcpSessionId,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
  });
  assert.equal(hijackSessionRes.status, 403);

  // DELETE /mcp teardown must close session so reuse returns 404
  const delSessionRes = await fetch(`${API_BASE}/mcp`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${restUser.token}`,
      'Mcp-Session-Id': mcpSessionId,
    },
  });
  assert.equal([200, 204].includes(delSessionRes.status), true);

  const afterDelRes = await fetch(`${API_BASE}/mcp`, {
    method: 'POST',
    headers: { ...mcpInitHeaders, 'Mcp-Session-Id': mcpSessionId },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
  });
  assert.equal(afterDelRes.status, 404);
  console.log('  [PASS] Raw Streamable HTTP MCP session lifecycle (initialize, Mcp-Session-Id, 403 isolation, DELETE teardown)');

  console.log('\nALL COMPREHENSIVE LIVE E2E SCENARIOS PASSED!');
}

main()
  .catch((err) => {
    console.error('Comprehensive E2E failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
