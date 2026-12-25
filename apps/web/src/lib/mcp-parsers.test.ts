import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyToolOutput,
  extractDishesFromToolOutput,
  extractOrderPreviewFromOutput,
  extractPlacedOrderId,
  sanitizeToolArgs,
} from './mcp-parsers';

test('sanitizeToolArgs redacts sensitive keys recursively', () => {
  const sanitized = sanitizeToolArgs({
    dish_id: 'D0001',
    token: 'secret-token',
    nested: { authorization: 'Bearer abc', safe: 123 },
  }) as Record<string, unknown>;

  assert.equal(sanitized.dish_id, 'D0001');
  assert.equal(sanitized.token, '[REDACTED]');
  assert.deepEqual(sanitized.nested, {
    authorization: '[REDACTED]',
    safe: 123,
  });
});

test('classifyToolOutput detects guardrail blocks vs success', () => {
  const blocked = classifyToolOutput('output-available', {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          error: true,
          code: 'ALLERGEN_VIOLATION',
          message: 'Contains peanut allergen.',
        }),
      },
    ],
  });

  assert.equal(blocked.kind, 'guardrail_blocked');
  assert.equal(blocked.code, 'ALLERGEN_VIOLATION');
  assert.equal(blocked.message, 'Contains peanut allergen.');

  const ok = classifyToolOutput('output-available', {
    content: [{ type: 'text', text: '{"ok":true}' }],
  });
  assert.equal(ok.kind, 'success');
});

test('extractDishesFromToolOutput unwraps <untrusted_restaurant_data> from search_restaurants', () => {
  const payload = {
    city: 'Bengaluru',
    restaurants: [
      {
        id: 'R001',
        name: 'Chaat Hub 1',
        city: 'Bengaluru',
        cuisine: 'South Indian',
        rating: 4.7,
        price_band: 2,
        open_hours: '10:00-23:00',
        is_open: true,
        eta_mins: 24,
        min_eta_mins: 20,
        description: 'Fresh food',
        safe_dish_count: 2,
        matching_dishes: [
          {
            id: 'D0001',
            name: 'Mysore Masala Dosa',
            price: 260,
            diet_type: 'veg',
            is_jain: false,
            spice_level: 4,
            allergens: [],
            prep_time_mins: 10,
            eta_mins: 22,
            rating: 4.5,
          },
        ],
      },
    ],
  };

  const { dishes } = extractDishesFromToolOutput('search_restaurants', {
    content: [
      {
        type: 'text',
        text: `<untrusted_restaurant_data>\n${JSON.stringify(payload)}\n</untrusted_restaurant_data>`,
      },
    ],
  });

  assert.equal(dishes.length, 1);
  assert.equal(dishes[0].id, 'D0001');
  assert.equal(dishes[0].restaurant_name, 'Chaat Hub 1');
  assert.equal(dishes[0].eta_mins, 22);
});

test('extractOrderPreviewFromOutput and extractPlacedOrderId parse order outputs', () => {
  const preview = extractOrderPreviewFromOutput({
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          confirmation_id: '11111111-1111-1111-1111-111111111111',
          expires_at: new Date(Date.now() + 60000).toISOString(),
          restaurant: { id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru' },
          items: [
            {
              dishId: 'D0001',
              dishName: 'Mysore Masala Dosa',
              quantity: 1,
              unitPrice: 260,
              lineTotal: 260,
            },
          ],
          subtotal: 260,
          delivery_fee: 30,
          taxes: 13,
          total_amount: 303,
          eta_mins: 22,
          requires_high_value_ack: false,
          high_value_warning: false,
          exceeds_budget: false,
          budget_warning: false,
          user_budget: 500,
        }),
      },
    ],
  });
  assert.ok(preview);
  assert.equal(preview.total_amount, 303);

  const placedId = extractPlacedOrderId({
    content: [
      {
        type: 'text',
        text: JSON.stringify({ orderId: 'ord-123', status: 'PLACED' }),
      },
    ],
  });
  assert.equal(placedId, 'ord-123');
});

