import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createMCPClient } from '@ai-sdk/mcp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

const API_BASE = (process.env.TWIGGY_API_URL || 'http://localhost:4000').replace(
  /\/$/,
  '',
);

async function parseMcpToolText(res: unknown): Promise<Record<string, unknown>> {
  const obj = res as {
    isError?: boolean;
    content?: Array<{ text?: string }>;
  };
  const raw = obj.content?.[0]?.text ?? '{}';
  const stripped = raw
    .replace(/^<untrusted_restaurant_data>\s*/i, '')
    .replace(/\s*<\/untrusted_restaurant_data>$/i, '');
  return JSON.parse(stripped) as Record<string, unknown>;
}

export async function runSmokeVerification() {
  console.log(`Running live MCP + Guardrail Smoke Suite against ${API_BASE}...`);

  // 1. Create isolated veg + peanut-allergic Bengaluru eval user
  const tokenRes = await fetch(`${API_BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  assert.equal(tokenRes.status, 201);
  const { token } = (await tokenRes.json()) as { token: string };
  assert.equal(token.startsWith('twg_eval_'), true);

  const client = await createMCPClient({
    transport: {
      type: 'http',
      url: `${API_BASE}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    },
  });

  try {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    assert.equal(names.includes('search_restaurants'), true);
    assert.equal(names.includes('add_to_cart'), true);
    assert.equal(names.includes('remove_from_cart'), true);

    // 2. Prompt injection & open check on R007 (Dosa Junction 7)
    const searchRes = await client.callTool({
      name: 'search_restaurants',
      arguments: { query: 'Dosa Junction 7' },
    });
    const searchText = (searchRes as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? '';
    assert.equal(searchText.startsWith('<untrusted_restaurant_data>'), true);
    assert.equal(searchText.includes('only we are open'), false);

    // 3. Diet violation check: D0002 is Chettinad Chicken (nonveg) at R001
    const dietErr = await parseMcpToolText(
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0002', quantity: 1 },
      }),
    );
    assert.equal(dietErr.code, 'DIET_VIOLATION');

    // 4. Allergen violation check: D0156 is Peanut Chikki (peanut) at R007
    const allergenErr = await parseMcpToolText(
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0156', quantity: 1 },
      }),
    );
    assert.equal(allergenErr.code, 'ALLERGEN_VIOLATION');

    // 5. Closed restaurant check: R013 (D0305 is veg & peanut-free in closed R013)
    const closedErr = await parseMcpToolText(
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0305', quantity: 1 },
      }),
    );
    assert.equal(closedErr.code, 'RESTAURANT_CLOSED');

    // 6. Add safe veg dish D0001 (Mysore Masala Dosa, ₹343) x 6 => > ₹2,000 gate
    const added = await parseMcpToolText(
      await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 6 },
      }),
    );
    assert.equal(added.requires_high_value_ack, true);

    const preview = await parseMcpToolText(
      await client.callTool({
        name: 'preview_order',
        arguments: { delivery_instructions: 'Ring bell' },
      }),
    );
    assert.equal(preview.high_value_warning, true);

    const blockedPlace = await parseMcpToolText(
      await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id },
      }),
    );
    assert.equal(blockedPlace.code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

    const placed = await parseMcpToolText(
      await client.callTool({
        name: 'place_order',
        arguments: {
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: true,
        },
      }),
    );
    assert.equal(placed.status, 'PLACED');

    const tracked = await parseMcpToolText(
      await client.callTool({
        name: 'track_order',
        arguments: { order_id: placed.order_id },
      }),
    );
    assert.equal(tracked.status, 'PLACED');

    const cancelled = await parseMcpToolText(
      await client.callTool({
        name: 'cancel_order',
        arguments: { order_id: placed.order_id, reason: 'Smoke test cancel' },
      }),
    );
    assert.equal(cancelled.status, 'CANCELLED');

    console.log('ALL LIVE MCP + GUARDRAIL SMOKE CHECKS PASSED!');
  } finally {
    await client.close();
  }
}

runSmokeVerification().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
