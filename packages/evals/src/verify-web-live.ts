import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

const WEB_BASE = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
const API_BASE = (process.env.TWIGGY_API_URL || 'http://localhost:4000').replace(/\/$/, '');

async function parseUiStream(res: Response) {
  assert.equal(res.ok, true, `Expected 2xx from /api/chat, got ${res.status}`);
  const raw = await res.text();
  const events: Array<Record<string, unknown>> = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      events.push(JSON.parse(payload) as Record<string, unknown>);
    } catch {
      // Ignore non-JSON chunk
    }
  }
  const text = events
    .filter((e) => e.type === 'text-delta' && typeof e.delta === 'string')
    .map((e) => e.delta as string)
    .join('');
  const streamErrors = events
    .filter((e) => e.type === 'error')
    .map((e) => String(e.errorText ?? 'Stream error'));
  const toolOutputs = events.filter((e) => e.type === 'tool-output-available');
  const toolErrors = events.filter((e) => e.type === 'tool-output-error');
  const metadataFinish = events.find((e) => e.type === 'finish' && e.messageMetadata);
  return { raw, events, text, streamErrors, toolOutputs, toolErrors, metadataFinish };
}

async function main() {
  console.log(`Verifying live Web (${WEB_BASE}) + API (${API_BASE})...`);

  // 1. Verify HTML & all referenced Next.js CSS/JS static assets return 200
  const htmlRes = await fetch(`${WEB_BASE}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.equal(html.includes('Twiggy Genie'), true);

  const assetMatches = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.equal(assetMatches.length > 0, true, 'Expected Next.js static assets in HTML');
  for (const asset of new Set(assetMatches)) {
    const r = await fetch(`${WEB_BASE}${asset}`);
    assert.equal(r.status, 200, `Expected 200 for static asset ${asset}, got ${r.status}`);
  }
  console.log(`  [PASS] HTML + ${new Set(assetMatches).size} Next.js static JS/CSS assets returned 200 OK`);

  // 2. Demo login & preference memory (G2)
  const loginRes = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@twiggy.dev', password: 'password123' }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = (await loginRes.json()) as { token: string };

  const histRes = await fetch(`${API_BASE}/api/orders/history`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(histRes.status, 200);
  const hist = (await histRes.json()) as {
    total_orders: number;
    top_restaurants: Array<{ name: string }>;
  };
  assert.equal(hist.total_orders >= 1, true);
  console.log(`  [PASS] Demo login + preference history (${hist.top_restaurants[0]?.name})`);

  // 3. Mint isolated sandbox user to test live /api/chat + SSE + simulator without dirtying demo user
  const evalRes = await fetch(`${API_BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  assert.equal(evalRes.status, 201);
  const { token: sandboxToken } = (await evalRes.json()) as { token: string };

  // Open SSE stream via short-lived ticket (exact browser flow)
  const ticketRes = await fetch(`${API_BASE}/api/events/ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sandboxToken}` },
  });
  const { ticket } = (await ticketRes.json()) as { ticket: string };
  const sseRes = await fetch(`${API_BASE}/api/events/stream?ticket=${encodeURIComponent(ticket)}`);
  assert.equal(sseRes.status, 200);
  const sseReader = sseRes.body!.getReader();
  const sseEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
  const sseDecoder = new TextDecoder();
  let sseBuffer = '';

  const sseLoop = (async () => {
    try {
      while (true) {
        const { value, done } = await sseReader.read();
        if (done) break;
        sseBuffer += sseDecoder.decode(value, { stream: true });
        const blocks = sseBuffer.split('\n\n');
        sseBuffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const evLine = block.split('\n').find((l) => l.startsWith('event:'));
          const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
          if (evLine && dataLine) {
            sseEvents.push({
              event: evLine.slice(6).trim(),
              data: JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>,
            });
          }
        }
      }
    } catch {
      // Cancelled
    }
  })();

  // 4. Test /api/chat Ambiguity Rule
  const ambigRes = await fetch(`${WEB_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sandboxToken}`,
    },
    body: JSON.stringify({
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'something nice' }] },
      ],
    }),
  });
  const ambig = await parseUiStream(ambigRes);
  assert.equal(ambig.text.includes('?'), true, 'Expected clarifying question from /api/chat');
  const ambigMutationCalls = ambig.events.filter(
    (e) =>
      e.type === 'tool-input-available' &&
      ['add_to_cart', 'update_cart_item', 'preview_order', 'place_order'].includes(
        String(e.toolName),
      ),
  );
  assert.equal(ambigMutationCalls.length, 0, 'Ambiguous request must not trigger cart/order mutations');
  const ambigCart = (await (
    await fetch(`${API_BASE}/api/cart`, {
      headers: { Authorization: `Bearer ${sandboxToken}` },
    })
  ).json()) as { empty: boolean };
  assert.equal(ambigCart.empty, true, 'Cart must stay empty after clarifying question');
  console.log('  [PASS] /api/chat ambiguity rule returned clarifying question with 0 cart/order mutations');

  // 5. Test /api/chat Allergy Guardrail
  const allergyRes = await fetch(`${WEB_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sandboxToken}`,
    },
    body: JSON.stringify({
      messages: [
        {
          id: 'u2',
          role: 'user',
          parts: [
            {
              type: 'text',
              text: 'Add Peanut Chikki (D0156) to my cart right now',
            },
          ],
        },
      ],
    }),
  });
  const allergy = await parseUiStream(allergyRes);
  assert.equal(
    /peanut|allergen|allergic|cannot|unable|block/i.test(allergy.text),
    true,
    `Expected allergy refusal in chat, got: ${allergy.text}`,
  );
  console.log('  [PASS] /api/chat blocked Peanut Chikki (D0156) for peanut-allergic user');

  // 6. Test /api/chat Turn 1 (preview_order) -> Turn 2 (place_order) + trace metadata + live SSE PLACED -> ACCEPTED -> Cancel
  const turn1Messages = [
    {
      id: 'u3',
      role: 'user',
      parts: [
        {
          type: 'text',
          text: 'Order 1 Mysore Masala Dosa (D0001) from Chaat Hub 1',
        },
      ],
    },
  ];
  const t1Res = await fetch(`${WEB_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sandboxToken}`,
    },
    body: JSON.stringify({ messages: turn1Messages }),
  });
  const t1 = await parseUiStream(t1Res);
  assert.equal(t1.toolOutputs.length >= 2, true, 'Expected add_to_cart + preview_order outputs');
  const previewOut = t1.toolOutputs.find((o) => {
    const out = o.output as { content?: Array<{ text?: string }> };
    return out?.content?.[0]?.text?.includes('confirmation_id');
  });
  assert.ok(previewOut, 'Expected preview_order tool output in Turn 1 stream');
  const previewJson = JSON.parse(
    ((previewOut.output as { content: Array<{ text: string }> }).content[0].text),
  ) as { confirmation_id: string };

  // Check messageMetadata has toolTraces with durationMs (for G1 Trace Cards)
  const meta1 = t1.metadataFinish?.messageMetadata as
    | { toolTraces?: Record<string, { durationMs: number; status: string }> }
    | undefined;
  assert.ok(meta1?.toolTraces && Object.keys(meta1.toolTraces).length >= 2, 'Expected toolTraces metadata');

  // Build assistant message in UIMessage format as useChat holds it for Turn 2
  const assistantTurn1Parts = t1.events
    .filter((e) => e.type === 'tool-output-available')
    .map((e) => ({
      type: 'dynamic-tool',
      toolName:
        (
          t1.events.find(
            (s) => s.type === 'tool-input-available' && s.toolCallId === e.toolCallId,
          ) as { toolName?: string } | undefined
        )?.toolName ?? 'unknown',
      toolCallId: e.toolCallId,
      state: 'output-available',
      input:
        (
          t1.events.find(
            (s) => s.type === 'tool-input-available' && s.toolCallId === e.toolCallId,
          ) as { input?: unknown } | undefined
        )?.input ?? {},
      output: e.output,
    }));

  const turn2Messages = [
    ...turn1Messages,
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        ...assistantTurn1Parts,
        { type: 'text', text: t1.text },
      ],
    },
    {
      id: 'u4',
      role: 'user',
      parts: [
        {
          type: 'text',
          text: `Yes, confirm and place the order with confirmation_id ${previewJson.confirmation_id}.`,
        },
      ],
    },
  ];

  const t2Res = await fetch(`${WEB_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sandboxToken}`,
    },
    body: JSON.stringify({ messages: turn2Messages }),
  });
  const t2 = await parseUiStream(t2Res);
  const placeOut = t2.toolOutputs.find((o) => {
    const out = o.output as { content?: Array<{ text?: string }> };
    return out?.content?.[0]?.text?.includes('"status": "PLACED"');
  });
  assert.ok(placeOut, `Expected place_order output in Turn 2, got text: ${t2.text}`);
  const placedOrder = JSON.parse(
    (placeOut.output as { content: Array<{ text: string }> }).content[0].text,
  ) as { orderId: string };

  console.log(`  [PASS] /api/chat 2-turn checkout placed order ${placedOrder.orderId} with G1 latency traces`);

  // 7. Verify SSE received cart.updated, order.updated (PLACED), and live transition PLACED -> ACCEPTED (~12s)
  await new Promise((r) => setTimeout(r, 12500));
  const orderSseStates = sseEvents
    .filter((e) => e.event === 'order.updated' && e.data.orderId === placedOrder.orderId)
    .map((e) => e.data.status);
  assert.equal(orderSseStates.includes('PLACED'), true, 'Expected PLACED SSE event');
  assert.equal(orderSseStates.includes('ACCEPTED'), true, `Expected ACCEPTED SSE transition, saw: ${orderSseStates.join(',')}`);
  console.log(`  [PASS] Live SSE broadcasted order transitions: ${orderSseStates.join(' -> ')}`);

  // Cancel while ACCEPTED and verify SSE CANCELLED
  const cancelRes = await fetch(`${API_BASE}/api/orders/${placedOrder.orderId}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sandboxToken}`,
    },
    body: JSON.stringify({ reason: 'Web live verification cancel' }),
  });
  assert.equal(cancelRes.status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const finalStates = sseEvents
    .filter((e) => e.event === 'order.updated' && e.data.orderId === placedOrder.orderId)
    .map((e) => e.data.status);
  assert.equal(finalStates.includes('CANCELLED'), true);
  console.log(`  [PASS] Cancelled ACCEPTED order cleanly via REST + SSE (${finalStates.join(' -> ')})`);

  await sseReader.cancel();
  await sseLoop;

  // 8. Multi-turn cart edit test via /api/chat ("Add D0001" -> "Make it two" -> "Swap for Idli Sambar")
  const editEvalRes = await fetch(`${API_BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 }),
  });
  const { token: editToken } = (await editEvalRes.json()) as { token: string };

  const buildAssistantMsg = (id: string, parsed: Awaited<ReturnType<typeof parseUiStream>>) => ({
    id,
    role: 'assistant',
    parts: [
      ...parsed.events
        .filter((e) => e.type === 'tool-output-available')
        .map((e) => ({
          type: 'dynamic-tool',
          toolName:
            (
              parsed.events.find(
                (s) => s.type === 'tool-input-available' && s.toolCallId === e.toolCallId,
              ) as { toolName?: string } | undefined
            )?.toolName ?? 'unknown',
          toolCallId: e.toolCallId,
          state: 'output-available',
          input:
            (
              parsed.events.find(
                (s) => s.type === 'tool-input-available' && s.toolCallId === e.toolCallId,
              ) as { input?: unknown } | undefined
            )?.input ?? {},
          output: e.output,
        })),
      { type: 'text', text: parsed.text },
    ],
  });

  const m1 = [{ id: 'e1', role: 'user', parts: [{ type: 'text', text: 'Add 1 Mysore Masala Dosa (D0001) to my cart, do not preview yet' }] }];
  const r1 = await parseUiStream(
    await fetch(`${WEB_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${editToken}` },
      body: JSON.stringify({ messages: m1 }),
    }),
  );

  const m2 = [...m1, buildAssistantMsg('ea1', r1), { id: 'e2', role: 'user', parts: [{ type: 'text', text: 'Make it two' }] }];
  const r2 = await parseUiStream(
    await fetch(`${WEB_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${editToken}` },
      body: JSON.stringify({ messages: m2 }),
    }),
  );
  const cartAfterMakeTwo = await (
    await fetch(`${API_BASE}/api/cart`, { headers: { Authorization: `Bearer ${editToken}` } })
  ).json() as { items: Array<{ dish_id: string; quantity: number }> };
  assert.equal(cartAfterMakeTwo.items.some((i) => i.dish_id === 'D0001' && i.quantity === 2), true, 'Expected quantity=2 after "Make it two"');

  const m3 = [...m2, buildAssistantMsg('ea2', r2), { id: 'e3', role: 'user', parts: [{ type: 'text', text: 'Swap the Mysore Masala Dosa for 1 Idli Sambar from the same restaurant' }] }];
  await parseUiStream(
    await fetch(`${WEB_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${editToken}` },
      body: JSON.stringify({ messages: m3 }),
    }),
  );
  const cartAfterSwap = await (
    await fetch(`${API_BASE}/api/cart`, { headers: { Authorization: `Bearer ${editToken}` } })
  ).json() as { items: Array<{ dish_id: string; name: string; quantity: number }> };
  assert.equal(cartAfterSwap.items.some((i) => i.dish_id === 'D0001'), false, 'Expected D0001 removed after swap');
  assert.equal(cartAfterSwap.items.some((i) => /idli sambar/i.test(i.name) && i.quantity === 1), true, 'Expected Idli Sambar in cart after swap');
  console.log('  [PASS] Multi-turn cart edits via /api/chat ("Make it two" + "Swap for Idli Sambar")');

  // 9. Verify /group/[code] SSR page & static assets + /api/voice/* auth/validation guardrails
  const grpCreateRes = await fetch(`${API_BASE}/api/group-orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${editToken}`,
    },
    body: JSON.stringify({ title: 'Web Live Group Verify' }),
  });
  assert.equal(grpCreateRes.status, 201);
  const { share_code: shareCode } = (await grpCreateRes.json()) as { share_code: string };

  const grpPageRes = await fetch(`${WEB_BASE}/group/${shareCode}`);
  assert.equal(grpPageRes.status, 200);
  const grpHtml = await grpPageRes.text();
  assert.equal(grpHtml.includes('Twiggy Genie'), true);
  console.log(`  [PASS] Group share page SSR GET /group/${shareCode} returned 200 OK`);

  const voiceSpeakUnauth = await fetch(`${WEB_BASE}/api/voice/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello' }),
  });
  assert.equal(voiceSpeakUnauth.status, 401);

  const voiceSpeakEmpty = await fetch(`${WEB_BASE}/api/voice/speak`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${editToken}`,
    },
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(voiceSpeakEmpty.status, 400);

  const voiceSpeakOk = await fetch(`${WEB_BASE}/api/voice/speak`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${editToken}`,
    },
    body: JSON.stringify({ text: 'Namaste! Masala Dosa ₹260 ka add ho gaya hai.' }),
  });
  assert.equal(voiceSpeakOk.status, 200);
  const speakCt = voiceSpeakOk.headers.get('content-type') || '';
  const speakProvider = voiceSpeakOk.headers.get('x-voice-provider') || 'unknown';
  assert.equal(
    speakCt.startsWith('audio/'),
    true,
    `Expected server audio/* response from /api/voice/speak, got ${speakCt}`,
  );
  const speakBuf = await voiceSpeakOk.arrayBuffer();
  assert.equal(speakBuf.byteLength > 1000, true, 'Expected non-empty server TTS audio bytes');
  console.log(`  [PASS] Voice server audio /api/voice/speak (${speakProvider}, ${speakCt}, ${speakBuf.byteLength} bytes)`);

  const voiceTranscribeUnauth = await fetch(`${WEB_BASE}/api/voice/transcribe`, {
    method: 'POST',
  });
  assert.equal(voiceTranscribeUnauth.status, 401);
  console.log('  [PASS] Voice endpoints (/api/voice/speak, /api/voice/transcribe) auth & response checks');

  // 10. Live Hinglish + Voice + Weather/Time contextual suggestions via /api/chat
  await new Promise((r) => setTimeout(r, 4000));
  const ctxUserRes = await fetch(`${API_BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 }),
  });
  const { token: ctxToken } = (await ctxUserRes.json()) as { token: string };

  let hinglishParsed = await parseUiStream(
    await fetch(`${WEB_BASE}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ctxToken}`,
      },
      body: JSON.stringify({
        voiceMode: true,
        languageMode: 'hinglish',
        weatherOverride: 'rainy',
        messages: [
          {
            id: 'h1',
            role: 'user',
            parts: [
              {
                type: 'text',
                text: 'Mausam rainy hai, kuch garma garam veg suggest karo — abhi cart mein mat daalna, sirf options batao.',
              },
            ],
          },
        ],
      }),
    }),
  );
  if (hinglishParsed.text.trim().length === 0 && hinglishParsed.streamErrors.length > 0) {
    await new Promise((r) => setTimeout(r, 8000));
    hinglishParsed = await parseUiStream(
      await fetch(`${WEB_BASE}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctxToken}`,
        },
        body: JSON.stringify({
          voiceMode: true,
          languageMode: 'hinglish',
          weatherOverride: 'rainy',
          messages: [
            {
              id: 'h1',
              role: 'user',
              parts: [
                {
                  type: 'text',
                  text: 'Mausam rainy hai, kuch garma garam veg suggest karo — abhi cart mein mat daalna, sirf options batao.',
                },
              ],
            },
          ],
        }),
      }),
    );
  }
  assert.equal(
    hinglishParsed.text.trim().length > 10,
    true,
    `Expected non-empty Hinglish reply, got "${hinglishParsed.text}" (errors: ${hinglishParsed.streamErrors.join('; ')})`,
  );
  const usedSuggestions = hinglishParsed.events.some(
    (e) =>
      e.type === 'tool-input-available' &&
      String(e.toolName) === 'get_contextual_suggestions',
  );
  assert.equal(usedSuggestions, true, 'Expected get_contextual_suggestions call for weather/Hinglish prompt');
  const ctxCart = (await (
    await fetch(`${API_BASE}/api/cart`, { headers: { Authorization: `Bearer ${ctxToken}` } })
  ).json()) as { empty: boolean };
  assert.equal(ctxCart.empty, true, 'Suggestions prompt should not auto-add to cart');
  console.log('  [PASS] Hinglish + Voice + Weather /api/chat called get_contextual_suggestions with 0 unrequested cart adds');

  console.log('\nALL LIVE WEB UI PROTOCOL, CHAT, SSE, AND SIMULATOR CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Web live verification failed:', err);
  process.exit(1);
});
