import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGenieSystemPrompt,
  evaluatePlaceOrderTurnGate,
  inspectPriorCheckoutPreview,
  type GateMessage,
} from '@twiggy/shared';
import { checkSlidingWindowLimit } from './lib/rate-limit';
import { resolveClientModelChoice, resolveLanguageModel } from './lib/llm';

test('checkSlidingWindowLimit allows requests up to limit and tracks remaining count', () => {
  const ns = `web-allow-${Date.now()}`;
  const r1 = checkSlidingWindowLimit(ns, 'user-a', 2, 60_000);
  const r2 = checkSlidingWindowLimit(ns, 'user-a', 2, 60_000);

  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
});

test('checkSlidingWindowLimit blocks overflow and isolates independent keys', () => {
  const ns = `web-block-${Date.now()}`;
  checkSlidingWindowLimit(ns, 'user-a', 1, 60_000);
  const blocked = checkSlidingWindowLimit(ns, 'user-a', 1, 60_000);
  const other = checkSlidingWindowLimit(ns, 'user-b', 1, 60_000);

  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.resetSeconds >= 1, true);
  assert.equal(other.allowed, true);
});

test('chat-gate blocks Turn 1 place_order before any prior preview turn', () => {
  const turn1: GateMessage[] = [
    { role: 'user', parts: [{ type: 'text', text: 'Order a dosa' }] },
  ];
  const decision = evaluatePlaceOrderTurnGate({
    priorState: inspectPriorCheckoutPreview(turn1),
    cartMutatedThisTurn: false,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'USER_CONFIRMATION_REQUIRED');
});

test('chat-gate allows regular order on confirmation turn after unmutated preview', () => {
  const turn2: GateMessage[] = [
    { role: 'user', parts: [{ type: 'text', text: 'Order a dosa' }] },
    {
      role: 'assistant',
      parts: [
        {
          type: 'tool-preview_order',
          state: 'output-available',
          output: {
            structuredContent: {
              confirmation_id: 'c-1',
              requires_high_value_ack: false,
              total_amount: 390,
            },
          },
        },
        {
          type: 'text',
          text: 'Order preview: ₹390 total, ETA 22m. Confirm?',
        },
      ],
    },
    { role: 'user', parts: [{ type: 'text', text: 'Yes, confirm' }] },
  ];

  const decision = evaluatePlaceOrderTurnGate({
    priorState: inspectPriorCheckoutPreview(turn2),
    cartMutatedThisTurn: false,
  });
  assert.equal(decision.allowed, true);
});

test('chat-gate blocks place_order if cart mutated during confirmation turn', () => {
  const turn2: GateMessage[] = [
    { role: 'user', parts: [{ type: 'text', text: 'Order a dosa' }] },
    {
      role: 'assistant',
      parts: [
        {
          type: 'tool-preview_order',
          state: 'output-available',
          output: {
            structuredContent: {
              confirmation_id: 'c-1',
              requires_high_value_ack: false,
              total_amount: 390,
            },
          },
        },
        { type: 'text', text: 'Total is ₹390. Confirm?' },
      ],
    },
    { role: 'user', parts: [{ type: 'text', text: 'Make it two instead' }] },
  ];

  const blocked = evaluatePlaceOrderTurnGate({
    priorState: inspectPriorCheckoutPreview(turn2),
    cartMutatedThisTurn: true,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, 'USER_CONFIRMATION_REQUIRED');
});

test('chat-gate blocks > ₹2,000 confirmation when assistant omitted warning text', () => {
  const missingWarning: GateMessage[] = [
    { role: 'user', parts: [{ type: 'text', text: 'Order 10 dosas' }] },
    {
      role: 'assistant',
      parts: [
        {
          type: 'tool-preview_order',
          state: 'output-available',
          output: {
            structuredContent: {
              confirmation_id: 'c-2',
              requires_high_value_ack: true,
              total_amount: 2800,
            },
          },
        },
        { type: 'text', text: 'Your total is ₹2,800. Reply yes to place.' },
      ],
    },
    { role: 'user', parts: [{ type: 'text', text: 'yes' }] },
  ];

  const blocked = evaluatePlaceOrderTurnGate({
    priorState: inspectPriorCheckoutPreview(missingWarning),
    cartMutatedThisTurn: false,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, 'HIGH_VALUE_WARNING_NOT_SHOWN');
});

test('resolveLanguageModel throws clearly when requested provider key is missing', () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  try {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GROQ_API_KEY;
    assert.throws(
      () => resolveLanguageModel({ provider: 'openai' }),
      /OPENAI_API_KEY/,
    );
    assert.throws(
      () => resolveLanguageModel({ provider: 'groq' }),
      /GROQ_API_KEY/,
    );
  } finally {
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
  }
});

test('shared buildGenieSystemPrompt handles users with empty order history cleanly', () => {
  const prompt = buildGenieSystemPrompt(
    {
      id: 'u-empty',
      city: 'Pune',
      address: 'Koregaon Park',
      diet: 'eggetarian',
      allergens: [],
      budget: 350,
    },
    null,
  );
  assert.equal(prompt.includes('City: Pune'), true);
  assert.equal(prompt.includes('No prior order history.'), true);
  assert.equal(prompt.includes('GST-inclusive with free delivery'), true);
  assert.equal(prompt.includes('budget_confirmed=true'), true);
  assert.equal(/₹30 (?:flat|delivery)|5% GST/.test(prompt), false);
});

test('resolveClientModelChoice only honours known providers and allowlisted model ids', () => {
  const prev = process.env.LLM_MODEL_ALLOWLIST;
  delete process.env.LLM_MODEL_ALLOWLIST;
  assert.deepEqual(resolveClientModelChoice({ provider: 'groq', modelId: 'gpt-5-pro' }), {
    provider: 'groq',
    modelId: undefined,
  });
  assert.deepEqual(resolveClientModelChoice({ provider: 'anthropic' }), {
    provider: undefined,
    modelId: undefined,
  });
  process.env.LLM_MODEL_ALLOWLIST = 'gemini-3.5-flash-lite, llama-3.3-70b-versatile';
  assert.equal(
    resolveClientModelChoice({ provider: 'groq', modelId: 'llama-3.3-70b-versatile' }).modelId,
    'llama-3.3-70b-versatile',
  );
  if (prev === undefined) delete process.env.LLM_MODEL_ALLOWLIST;
  else process.env.LLM_MODEL_ALLOWLIST = prev;
});
