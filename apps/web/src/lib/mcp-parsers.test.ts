import assert from 'node:assert/strict';
import test from 'node:test';
import { convertToModelMessages, type UIMessage } from 'ai';
import type { CartSummary, GenieMessageMetadata, OrderPreviewPayload } from '@/types/twiggy';
import {
  classifyToolOutput,
  extractDishesFromToolOutput,
  extractOrderPreviewFromOutput,
  extractPlacedOrderId,
  findLatestValidPreviewId,
  formatApiErrorMessage,
  isPreviewOutOfSyncWithCart,
  looksLikeSafetyRefusalText,
  sanitizeMessagesForReplay,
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

test('extractDishesFromToolOutput unwraps <untrusted_restaurant_data> and preserves restaurant_city', () => {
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
  assert.equal(dishes[0].restaurant_city, 'Bengaluru');
  assert.equal(dishes[0].eta_mins, 22);
});

test('extractOrderPreviewFromOutput and extractPlacedOrderId parse order outputs safely', () => {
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

  const errorPlace = extractPlacedOrderId({
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: true, code: 'CONFIRMATION_EXPIRED' }),
      },
    ],
  });
  assert.equal(errorPlace, null);
});

test('sanitizeMessagesForReplay strips unfinished tool calls so convertToModelMessages emits zero orphaned tool-calls', async () => {
  const rawMessages: UIMessage<GenieMessageMetadata>[] = [
    { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Find spicy food' }] },
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'search_restaurants',
          toolCallId: 'call_aborted',
          state: 'input-available',
          input: { spice_level: 'spicy' },
        },
      ],
    },
    { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Try again' }] },
  ];

  const sanitized = sanitizeMessagesForReplay(rawMessages);
  const modelMsgs = await convertToModelMessages(sanitized);

  for (const m of modelMsgs) {
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      const hasToolCall = m.content.some((c) => c.type === 'tool-call');
      assert.equal(hasToolCall, false, 'Aborted tool-call must not leak to LLM history');
    }
  }
});

test('findLatestValidPreviewId tracks preview lifecycle across cart mutations, blocks, and placement', () => {
  const previewOut = {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          confirmation_id: 'conf-1',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          restaurant: { id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru' },
          items: [{ dishId: 'D0001', dishName: 'Dosa', quantity: 1, unitPrice: 200, lineTotal: 200 }],
          subtotal: 200,
          delivery_fee: 30,
          taxes: 10,
          total_amount: 240,
          eta_mins: 20,
          requires_high_value_ack: false,
          high_value_warning: false,
          exceeds_budget: false,
          budget_warning: false,
          user_budget: 500,
        }),
      },
    ],
  };

  const withFailedAdd: UIMessage<GenieMessageMetadata>[] = [
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        { type: 'dynamic-tool', toolName: 'preview_order', toolCallId: 'p1', state: 'output-available', input: {}, output: previewOut },
        {
          type: 'dynamic-tool',
          toolName: 'add_to_cart',
          toolCallId: 'c1',
          state: 'output-available',
          input: {},
          output: { isError: true, content: [{ type: 'text', text: '{"error":true,"code":"ALLERGEN_VIOLATION"}' }] },
        },
      ],
    },
  ];
  assert.equal(findLatestValidPreviewId(withFailedAdd), 'conf-1');

  const withSuccessfulCartMutation: UIMessage<GenieMessageMetadata>[] = [
    ...withFailedAdd,
    {
      id: 'a2',
      role: 'assistant',
      parts: [
        {
          type: 'dynamic-tool',
          toolName: 'update_cart_item',
          toolCallId: 'u1',
          state: 'output-available',
          input: {},
          output: { content: [{ type: 'text', text: '{"empty":false}' }] },
        },
      ],
    },
  ];
  assert.equal(findLatestValidPreviewId(withSuccessfulCartMutation), null);
});

test('isPreviewOutOfSyncWithCart detects cart edits after preview', () => {
  const preview: OrderPreviewPayload = {
    confirmation_id: 'conf-1',
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    restaurant: { id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru' },
    items: [{ dishId: 'D0001', dishName: 'Dosa', quantity: 1, unitPrice: 260, lineTotal: 260 }],
    subtotal: 260,
    delivery_fee: 30,
    taxes: 13,
    total_amount: 303,
    eta_mins: 24,
    requires_high_value_ack: false,
    high_value_warning: false,
    exceeds_budget: false,
    budget_warning: false,
    user_budget: 500,
  };

  const matchingCart: CartSummary = {
    empty: false,
    restaurant: { id: 'R001', name: 'Chaat Hub 1', city: 'Bengaluru', cuisine: 'South Indian', is_open: true },
    items: [{ dish_id: 'D0001', name: 'Dosa', quantity: 1, unit_price: 260, line_total: 260, diet_type: 'veg', is_jain: false, allergens: [], prep_time_mins: 10 }],
    subtotal: 260,
    delivery_fee: 30,
    taxes: 13,
    total_amount: 303,
    eta_mins: 24,
    requires_high_value_ack: false,
    budget: 500,
    exceeds_budget: false,
    safety_warnings: [],
  };

  assert.equal(isPreviewOutOfSyncWithCart(preview, matchingCart), false);
  assert.equal(
    isPreviewOutOfSyncWithCart(preview, { ...matchingCart, empty: true, items: [], total_amount: 0 }),
    true,
  );
  assert.equal(
    isPreviewOutOfSyncWithCart(preview, {
      ...matchingCart,
      items: [{ ...matchingCart.items[0], quantity: 2, line_total: 520 }],
      total_amount: 576,
    }),
    true,
  );
});

test('looksLikeSafetyRefusalText avoids false positives on safe replies while catching refusals', () => {
  assert.equal(
    looksLikeSafetyRefusalText(
      'All dishes below are completely safe for your peanut allergen and vegetarian profile!',
      false,
      false,
    ),
    false,
  );
  assert.equal(
    looksLikeSafetyRefusalText(
      'No dishes were blocked by your dietary guardrail.',
      false,
      false,
    ),
    false,
  );
  assert.equal(
    looksLikeSafetyRefusalText(
      'I cannot add Peanut Chikki because it conflicts with your peanut allergen.',
      false,
      false,
    ),
    true,
  );
  assert.equal(
    looksLikeSafetyRefusalText(
      'I cannot add Peanut Chikki because it conflicts with your peanut allergen.',
      true,
      false,
    ),
    false,
  );
});

test('formatApiErrorMessage extracts Zod validation details when message is omitted', () => {
  const zodErr = {
    error: 'VALIDATION_ERROR',
    details: {
      formErrors: [],
      fieldErrors: {
        email: ['Invalid email'],
        budget: ['Number must be greater than 0'],
      },
    },
  };
  assert.equal(
    formatApiErrorMessage(zodErr, 'Fallback'),
    'email: Invalid email • budget: Number must be greater than 0',
  );
  assert.equal(
    formatApiErrorMessage({ message: 'Explicit error' }, 'Fallback'),
    'Explicit error',
  );
});
