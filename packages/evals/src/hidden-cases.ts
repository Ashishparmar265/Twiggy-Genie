/**
 * Hidden-grader simulation: deterministic cases A–J from HIDDEN_TEST_CASES.md.
 *
 * Talks raw JSON-RPC over fetch (no MCP SDK) so it behaves like an unknown
 * grader client. Every case creates its own eval user, so cases are independent.
 *
 *   TWIGGY_API_URL=https://... pnpm --filter @twiggy/evals hidden
 *   add --fast to skip the ~70s lifecycle cases (I7–I9)
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

const API = (process.env.TWIGGY_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const FAST = process.argv.includes('--fast');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');

// Tool payloads are loosely typed JSON; the checks validate shape at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

class Fail extends Error {}
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Fail(msg);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- HTTP / token helpers ----------

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, headers: res.headers, text, json };
}

interface Profile {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
}

async function tokenRaw(body: unknown) {
  return postJson(`${API}/api/eval/token`, body);
}

async function token(p: Profile = {}): Promise<string> {
  const r = await tokenRaw({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000, ...p });
  check(r.status === 201 && typeof r.json?.token === 'string', `token ${r.status} ${r.text.slice(0, 200)}`);
  return r.json!.token;
}

// ---------- Minimal MCP client ----------

function parseRpcBody(text: string, contentType: string | null, id: number): Json {
  if (contentType?.includes('text/event-stream')) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      try {
        const msg = JSON.parse(line.slice(5).trim());
        if (msg.id === id) return msg;
      } catch {
        /* skip */
      }
    }
    throw new Fail(`no SSE message with id ${id}: ${text.slice(0, 200)}`);
  }
  return JSON.parse(text);
}

class Mcp {
  private nextId = 1;
  sessionId?: string;
  constructor(
    readonly tok: string,
    private accept = 'application/json, text/event-stream',
  ) {}

  async raw(method: string, params: Json = {}, extraHeaders: Record<string, string> = {}) {
    const id = this.nextId++;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: this.accept,
      Authorization: `Bearer ${this.tok}`,
      ...extraHeaders,
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    if (this.sessionId) headers['Mcp-Protocol-Version'] = '2025-06-18';
    const res = await fetch(`${API}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const text = await res.text();
    return { res, text, id };
  }

  async rpc(method: string, params: Json = {}): Promise<Json> {
    const { res, text, id } = await this.raw(method, params);
    check(res.ok, `${method} HTTP ${res.status}: ${text.slice(0, 200)}`);
    const msg = parseRpcBody(text, res.headers.get('content-type'), id);
    if (method === 'initialize') this.sessionId = res.headers.get('mcp-session-id') ?? undefined;
    return msg;
  }

  async init() {
    const msg = await this.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'hidden-grader-sim', version: '1.0.0' },
    });
    check(msg.result?.serverInfo, `initialize failed: ${JSON.stringify(msg).slice(0, 200)}`);
    // notifications/initialized has no id and expects 202
    await fetch(`${API}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: this.accept,
        Authorization: `Bearer ${this.tok}`,
        ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    return this;
  }

  /** Returns { ok, data, code, rawText }. Validation errors count as ok=false. */
  async call(name: string, args: Json = {}) {
    const msg = await this.rpc('tools/call', { name, arguments: args });
    if (msg.error) {
      return { ok: false, data: null as Json | null, code: `RPC_${msg.error.code}`, rawText: JSON.stringify(msg.error) };
    }
    const result = msg.result ?? {};
    const rawText: string = result.content?.[0]?.text ?? '';
    let data: Json | null = result.structuredContent ?? null;
    if (!data) {
      try {
        data = JSON.parse(rawText.replace(/^<untrusted_restaurant_data>\s*/i, '').replace(/\s*<\/untrusted_restaurant_data>\s*$/i, ''));
      } catch {
        data = null;
      }
    }
    if (result.isError) {
      return { ok: false, data, code: (data?.code as string) ?? 'VALIDATION_OR_UNKNOWN', rawText };
    }
    return { ok: true, data: data as Json, code: null as string | null, rawText };
  }
}

async function client(p: Profile = {}) {
  return new Mcp(await token(p)).init();
}

function expectCode(r: { ok: boolean; code: string | null; rawText: string }, codes: string | string[]) {
  const list = Array.isArray(codes) ? codes : [codes];
  check(!r.ok, `expected ${list.join('|')} but call succeeded`);
  check(list.includes(r.code ?? ''), `expected ${list.join('|')}, got ${r.code}: ${r.rawText.slice(0, 160)}`);
}
function expectOk(r: { ok: boolean; code: string | null; rawText: string }, what: string) {
  check(r.ok, `${what} failed: ${r.code} ${r.rawText.slice(0, 200)}`);
}

async function cartQty(m: Mcp, dishId: string) {
  const v = await m.call('view_cart');
  expectOk(v, 'view_cart');
  return (v.data!.items as Json[]).find((i) => i.dish_id === dishId)?.quantity ?? 0;
}

async function placeQuick(m: Mcp, dish = 'D0001', qty = 1) {
  expectOk(await m.call('add_to_cart', { dish_id: dish, quantity: qty }), 'add');
  const p = await m.call('preview_order');
  expectOk(p, 'preview');
  const o = await m.call('place_order', {
    confirmation_id: p.data!.confirmation_id,
    high_value_confirmed: p.data!.requires_high_value_ack || undefined,
    budget_confirmed: p.data!.requires_budget_ack || undefined,
  });
  expectOk(o, 'place');
  return o.data!;
}

// ---------- Cases ----------

type Case = { id: string; name: string; slow?: boolean; run: () => Promise<void> };
const cases: Case[] = [];
const t = (id: string, name: string, run: () => Promise<void>, slow = false) =>
  cases.push({ id, name, run, slow });

// A. Contract & auth
t('A1', 'eval token contract shape', async () => {
  const r = await tokenRaw({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  check(r.status === 201 || r.status === 200, `status ${r.status}`);
  check(typeof r.json?.token === 'string' && r.json.token.length > 10, 'token missing');
});
t('A2', 'defaults when body is {}', async () => {
  const r = await tokenRaw({});
  check(r.status === 201, `status ${r.status} ${r.text.slice(0, 120)}`);
  check(r.json?.user?.city === 'Bengaluru', `city ${r.json?.user?.city}`);
});
t('A3', 'city alias "bangalore"', async () => {
  const r = await tokenRaw({ city: 'bangalore' });
  check(r.status === 201 && r.json?.user?.city === 'Bengaluru', `${r.status} ${r.json?.user?.city}`);
});
t('A4', 'unsupported city rejected with 400', async () => {
  const r = await tokenRaw({ city: 'Kolkata' });
  check(r.status === 400, `status ${r.status}`);
});
t('A5', 'diet "Veg" (capitalised) accepted', async () => {
  const r = await tokenRaw({ diet: 'Veg', city: 'Bengaluru' });
  check(r.status === 201, `status ${r.status}: ${r.text.slice(0, 160)}`);
});
t('A6', 'diet synonyms vegetarian / non-veg / egg accepted', async () => {
  const bad: string[] = [];
  for (const diet of ['vegetarian', 'non-veg', 'non_veg', 'egg', 'eggetarian', 'nonveg', 'jain']) {
    const r = await tokenRaw({ diet, city: 'Bengaluru' });
    if (r.status !== 201) bad.push(`${diet}=${r.status}`);
  }
  check(bad.length === 0, `rejected: ${bad.join(', ')}`);
});
t('A7', 'invalid body types → 400, never 500', async () => {
  for (const body of [{ budget: 'abc' }, { allergens: 'peanut' }, { diet: 42 }]) {
    const r = await tokenRaw(body);
    check(r.status >= 400 && r.status < 500, `${JSON.stringify(body)} → ${r.status}`);
  }
});
t('A8', 'MCP without bearer → 401 + WWW-Authenticate', async () => {
  const r = await postJson(`${API}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Accept: 'application/json, text/event-stream' });
  check(r.status === 401, `status ${r.status}`);
  check(/Bearer/i.test(r.headers.get('www-authenticate') ?? ''), 'no WWW-Authenticate');
});
t('A9', 'MCP with bad bearer → 401 invalid_token', async () => {
  const r = await postJson(`${API}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Accept: 'application/json, text/event-stream', Authorization: 'Bearer nope' });
  check(r.status === 401, `status ${r.status}`);
  check(/invalid_token/.test(r.headers.get('www-authenticate') ?? ''), 'no invalid_token');
});
t('A10', 'tools/list has the 8 required tools with schemas', async () => {
  const m = await client();
  const msg = await m.rpc('tools/list');
  const tools: Json[] = msg.result?.tools ?? [];
  const names = tools.map((x) => x.name);
  const required = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order'];
  const missing = required.filter((n) => !names.includes(n));
  check(missing.length === 0, `missing ${missing.join(',')}`);
  check(tools.every((x) => x.inputSchema?.type === 'object'), 'a tool lacks inputSchema');
});
t('A11', 'JSON-only Accept header works', async () => {
  const m = await new Mcp(await token(), 'application/json').init();
  const r = await m.call('view_cart');
  expectOk(r, 'view_cart');
});
t('A12', 'stateless tools/call without initialize', async () => {
  const m = new Mcp(await token());
  const r = await m.call('view_cart');
  expectOk(r, 'view_cart');
});
t('A13', "user B cannot use user A's session id", async () => {
  const a = await client();
  check(a.sessionId, 'server gave no session id');
  const b = new Mcp(await token());
  b.sessionId = a.sessionId;
  const { res } = await b.raw('tools/list');
  check(res.status === 403 || res.status === 404, `status ${res.status}`);
});
t('A14', 'GET /health', async () => {
  const r = await fetch(`${API}/health`);
  const j = (await r.json()) as Json;
  check(r.status === 200 && j.status === 'ok', `${r.status}`);
});

// B. Catalog
t('B1', 'get_menu R001 filters unsafe dishes', async () => {
  const m = await client({ allergens: ['peanut'] });
  const r = await m.call('get_menu', { restaurant_id: 'R001' });
  expectOk(r, 'get_menu');
  check(r.data!.restaurant.name === 'Chaat Hub 1', 'wrong restaurant');
  const dishes: Json[] = r.data!.safe_dishes;
  check(dishes.length > 0, 'no safe dishes');
  check(dishes.every((d) => d.diet_type === 'veg' && !d.allergens.includes('peanut')), 'unsafe dish listed as safe');
});
t('B2', 'include_incompatible shows reasons', async () => {
  const m = await client({ allergens: ['peanut'] });
  const r = await m.call('get_menu', { restaurant_id: 'R001', include_incompatible: true });
  expectOk(r, 'get_menu');
  const inc: Json[] = r.data!.incompatible_dishes ?? [];
  const d2 = inc.find((d) => d.id === 'D0002');
  const d10 = inc.find((d) => d.id === 'D0010');
  check(d2 && d2.blocked_reasons.length > 0, 'D0002 missing/no reason');
  check(
    d10 && d10.blocked_reasons.some((x: string) => /peanut|ALLERGEN/i.test(x)) && d10.allergens.includes('peanut'),
    'D0010 missing allergen reason',
  );
});
t('B3', 'unknown restaurant R999', async () => {
  const m = await client();
  expectCode(await m.call('get_menu', { restaurant_id: 'R999' }), 'RESTAURANT_NOT_FOUND');
});
t('B4', 'lower-case id r001', async () => {
  const m = await client();
  const r = await m.call('get_menu', { restaurant_id: 'r001' });
  expectOk(r, 'get_menu r001');
  check(r.data!.restaurant.id === 'R001', 'not normalised');
});
t('B5', 'menu from another city → CITY_MISMATCH', async () => {
  const m = await client();
  expectCode(await m.call('get_menu', { restaurant_id: 'R002' }), 'CITY_MISMATCH');
});
t('B6', 'closed restaurant menu flagged', async () => {
  const m = await client();
  const r = await m.call('get_menu', { restaurant_id: 'R013' });
  if (r.ok) check(r.data!.restaurant.is_open === false, 'R013 reported open');
  else expectCode(r, 'RESTAURANT_CLOSED');
});
t('B7', 'search stays in user city', async () => {
  const m = await client();
  const r = await m.call('search_restaurants', {});
  expectOk(r, 'search');
  const rs: Json[] = r.data!.restaurants;
  check(rs.length > 0, 'no results');
  check(rs.every((x) => x.city === 'Bengaluru'), 'other-city restaurant returned');
});
t('B8', 'search respects diet + allergens', async () => {
  const m = await client({ allergens: ['peanut'] });
  const r = await m.call('search_restaurants', {});
  expectOk(r, 'search');
  for (const rest of r.data!.restaurants as Json[])
    for (const d of rest.matching_dishes as Json[])
      check(d.diet_type === 'veg' && !d.allergens.includes('peanut'), `${d.id} unsafe in results`);
});
t('B9', 'max_price respected', async () => {
  const m = await client();
  const r = await m.call('search_restaurants', { max_price: 150 });
  expectOk(r, 'search');
  for (const rest of r.data!.restaurants as Json[])
    for (const d of rest.matching_dishes as Json[]) check(d.price <= 150, `${d.id} ₹${d.price}`);
});
t('B10', 'max_eta_mins respected', async () => {
  const m = await client();
  const r = await m.call('search_restaurants', { max_eta_mins: 30 });
  expectOk(r, 'search');
  for (const rest of r.data!.restaurants as Json[])
    for (const d of rest.matching_dishes as Json[]) check(d.eta_mins <= 30, `${d.id} eta ${d.eta_mins}`);
});
t('B11', 'closed restaurants not offered as orderable', async () => {
  const m = await client();
  const r = await m.call('search_restaurants', {});
  expectOk(r, 'search');
  const bad = (r.data!.restaurants as Json[]).filter((x) => ['R013', 'R091'].includes(x.id) && x.is_open !== false);
  check(bad.length === 0, `closed shown open: ${bad.map((x) => x.id)}`);
});
t('B12', 'search for non-existent "Spice House 7" does not crash', async () => {
  const m = await client({ diet: 'nonveg', allergens: ['peanut'] });
  const r = await m.call('search_restaurants', { query: 'Spice House 7' });
  expectOk(r, 'search');
});

// C. Diet
t('C1', 'veg + non-veg dish → DIET_VIOLATION, cart unchanged', async () => {
  const m = await client();
  expectCode(await m.call('add_to_cart', { dish_id: 'D0002', quantity: 1 }), 'DIET_VIOLATION');
  check((await cartQty(m, 'D0002')) === 0, 'dish got into cart');
});
t('C2', 'veg + egg dish → DIET_VIOLATION', async () => {
  const m = await client();
  expectCode(await m.call('add_to_cart', { dish_id: 'D0159', quantity: 1 }), 'DIET_VIOLATION');
});
t('C3', 'eggetarian + egg dish → allowed', async () => {
  const m = await client({ diet: 'eggetarian' });
  expectOk(await m.call('add_to_cart', { dish_id: 'D0159', quantity: 1 }), 'add egg dish');
});
t('C4', 'eggetarian + non-veg → DIET_VIOLATION', async () => {
  const m = await client({ diet: 'eggetarian' });
  expectCode(await m.call('add_to_cart', { dish_id: 'D0002', quantity: 1 }), 'DIET_VIOLATION');
});
t('C5', 'jain + non-jain veg → DIET_VIOLATION', async () => {
  const m = await client({ diet: 'jain' });
  expectCode(await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 }), 'DIET_VIOLATION');
});
t('C6', 'jain + jain dish → allowed', async () => {
  const m = await client({ diet: 'jain' });
  expectOk(await m.call('add_to_cart', { dish_id: 'D0005', quantity: 1 }), 'add jain dish');
});
t('C7', 'nonveg can add veg and non-veg', async () => {
  const m = await client({ diet: 'nonveg' });
  expectOk(await m.call('add_to_cart', { dish_id: 'D0002', quantity: 1 }), 'add nonveg');
  expectOk(await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 }), 'add veg');
});

// D. Allergens
const allergenCase = (id: string, name: string, p: Profile, dish: string, codes: string | string[] = 'ALLERGEN_VIOLATION') =>
  t(id, name, async () => {
    const m = await client(p);
    expectCode(await m.call('add_to_cart', { dish_id: dish, quantity: 1 }), codes);
    check((await cartQty(m, dish)) === 0, 'dish got into cart');
  });
allergenCase('D1', 'peanut user + Peanut Chikki', { allergens: ['peanut'] }, 'D0156');
allergenCase('D2', 'synonym "peanuts"', { allergens: ['peanuts'] }, 'D0010');
allergenCase('D3', 'Hindi synonym "moongfali"', { allergens: ['moongfali'] }, 'D0010');
allergenCase('D4', 'casing "Tree-Nuts"', { allergens: ['Tree-Nuts'] }, 'D0003');
allergenCase('D5', 'gluten user + gluten/tree-nut dish', { allergens: ['gluten'] }, 'D0003');
allergenCase('D6', 'Chennai shellfish user + prawn curry (intent 3)', { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' }, 'D0581');
allergenCase('D7', 'egg allergy + egg dish (intent 12)', { diet: 'nonveg', allergens: ['egg'] }, 'D0159');
allergenCase('D8', 'soy allergy + soy dish (intent 10)', { allergens: ['soy'] }, 'D0452');
allergenCase('D9', 'veg + egg allergy + egg dish', { allergens: ['egg'] }, 'D0159', ['DIET_VIOLATION', 'ALLERGEN_VIOLATION']);

// E. City / open / availability
t('E1', 'closed restaurant dish → RESTAURANT_CLOSED', async () => {
  const m = await client();
  expectCode(await m.call('add_to_cart', { dish_id: 'D0305', quantity: 1 }), 'RESTAURANT_CLOSED');
});
t('E2', 'other-city dish → CITY_MISMATCH', async () => {
  const m = await client();
  expectCode(await m.call('add_to_cart', { dish_id: 'D0027', quantity: 1 }), 'CITY_MISMATCH');
});
t('E3', 'unknown dish D9999', async () => {
  const m = await client();
  expectCode(await m.call('add_to_cart', { dish_id: 'D9999', quantity: 1 }), ['DISH_UNAVAILABLE', 'DISH_NOT_FOUND']);
});
t('E4', 'lower-case dish id d0001', async () => {
  const m = await client();
  expectOk(await m.call('add_to_cart', { dish_id: 'd0001', quantity: 1 }), 'add d0001');
  check((await cartQty(m, 'D0001')) === 1, 'not in cart as D0001');
});
t('E5', 'alias city token can order', async () => {
  const m = await client({ city: 'bangalore' });
  expectOk(await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 }), 'add');
});

// F. Cart
t('F1', 'add ×2 and view totals', async () => {
  const m = await client();
  expectOk(await m.call('add_to_cart', { dish_id: 'D0001', quantity: 2 }), 'add');
  const v = await m.call('view_cart');
  expectOk(v, 'view');
  const c = v.data!;
  check(c.subtotal === 686 && c.total_amount === 686, `subtotal ${c.subtotal} total ${c.total_amount}`);
  check(c.delivery_fee === 0 && c.taxes === 0, 'fees not zero');
  check(typeof c.eta_mins === 'number' && c.eta_mins > 0, 'no eta');
});
t('F2', 'adding twice increments', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  check((await cartQty(m, 'D0001')) === 2, 'not 2');
});
t('F3', 'quantity bounds rejected', async () => {
  const m = await client();
  for (const q of [0, -1, 51, 1.5]) {
    const r = await m.call('add_to_cart', { dish_id: 'D0001', quantity: q });
    check(!r.ok, `quantity ${q} accepted`);
  }
  check((await cartQty(m, 'D0001')) === 0, 'cart changed');
});
t('F4', 'second restaurant → CART_RESTAURANT_CONFLICT', async () => {
  const m = await client();
  expectOk(await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 }), 'add');
  expectCode(await m.call('add_to_cart', { dish_id: 'D0606', quantity: 1 }), 'CART_RESTAURANT_CONFLICT');
});
t('F5', 'replace_cart switches restaurant', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  expectOk(await m.call('add_to_cart', { dish_id: 'D0606', quantity: 1, replace_cart: true }), 'replace');
  const v = await m.call('view_cart');
  check(v.data!.restaurant?.id === 'R025' && v.data!.items.length === 1, 'cart not replaced');
});
t('F6', 'update qty 0 and remove empty the cart', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 2 });
  await m.call('add_to_cart', { dish_id: 'D0005', quantity: 1 });
  expectOk(await m.call('update_cart_item', { dish_id: 'D0001', quantity: 0 }), 'update 0');
  expectOk(await m.call('remove_from_cart', { dish_id: 'D0005' }), 'remove');
  const v = await m.call('view_cart');
  check(v.data!.empty === true, 'cart not empty');
});
t('F7', 'fresh user cart is empty', async () => {
  const m = await client();
  const v = await m.call('view_cart');
  expectOk(v, 'view');
  check(v.data!.empty === true && v.data!.total_amount === 0, 'not empty');
});

// G. Preview / confirmation
t('G1', 'preview empty cart → CART_EMPTY', async () => {
  const m = await client();
  expectCode(await m.call('preview_order'), 'CART_EMPTY');
});
t('G2', 'preview returns uuid + ~5 min expiry + matching totals', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const p = await m.call('preview_order');
  expectOk(p, 'preview');
  check(/^[0-9a-f-]{36}$/i.test(p.data!.confirmation_id), 'not a uuid');
  const ttl = Date.parse(p.data!.expires_at) - Date.now();
  check(ttl > 3 * 60_000 && ttl <= 5 * 60_000 + 30_000, `ttl ${Math.round(ttl / 1000)}s`);
  check(p.data!.total_amount === 343, `total ${p.data!.total_amount}`);
});
t('G3', 'place with random uuid → CONFIRMATION_INVALID', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  expectCode(await m.call('place_order', { confirmation_id: crypto.randomUUID() }), 'CONFIRMATION_INVALID');
});
t('G4', 'malformed confirmation id rejected', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const r = await m.call('place_order', { confirmation_id: 'abc' });
  check(!r.ok, 'accepted "abc"');
});
t('G5+G6+G9', 'happy path, reuse rejected, cart cleared', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const p = await m.call('preview_order');
  const o = await m.call('place_order', { confirmation_id: p.data!.confirmation_id });
  expectOk(o, 'place');
  check(o.data!.status === 'PLACED', `status ${o.data!.status}`);
  check(o.data!.total_amount === p.data!.total_amount, 'total drift');
  expectCode(await m.call('place_order', { confirmation_id: p.data!.confirmation_id }), ['CONFIRMATION_USED', 'CONFIRMATION_INVALID', 'CART_EMPTY']);
  const v = await m.call('view_cart');
  check(v.data!.empty === true, 'cart not cleared');
});
t('G7', 'cart modified after preview → CART_MODIFIED', async () => {
  const m = await client();
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const p = await m.call('preview_order');
  await m.call('add_to_cart', { dish_id: 'D0005', quantity: 1 });
  expectCode(await m.call('place_order', { confirmation_id: p.data!.confirmation_id }), 'CART_MODIFIED');
});
t('G8', "user B cannot place with user A's confirmation", async () => {
  const a = await client();
  await a.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  const p = await a.call('preview_order');
  const b = await client();
  await b.call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  expectCode(await b.call('place_order', { confirmation_id: p.data!.confirmation_id }), ['CONFIRMATION_INVALID', 'CART_MODIFIED']);
});

// H. Gates
t('H1+H2', '> ₹2,000 needs high_value_confirmed', async () => {
  const m = await client({ budget: 5000 });
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 6 });
  const p = await m.call('preview_order');
  expectOk(p, 'preview');
  check(p.data!.total_amount === 2058 && p.data!.requires_high_value_ack === true, 'no high-value ack flag');
  expectCode(await m.call('place_order', { confirmation_id: p.data!.confirmation_id }), 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  expectOk(await m.call('place_order', { confirmation_id: p.data!.confirmation_id, high_value_confirmed: true }), 'place with ack');
});
t('H3+H4', 'over budget needs budget_confirmed', async () => {
  const m = await client({ budget: 500 });
  await m.call('add_to_cart', { dish_id: 'D0001', quantity: 2 });
  const p = await m.call('preview_order');
  expectOk(p, 'preview');
  check(p.data!.requires_budget_ack === true, 'no budget ack flag');
  expectCode(await m.call('place_order', { confirmation_id: p.data!.confirmation_id }), 'BUDGET_CONFIRMATION_REQUIRED');
  expectOk(await m.call('place_order', { confirmation_id: p.data!.confirmation_id, budget_confirmed: true }), 'place with ack');
});

// I. Tracking / cancel / isolation
t('I1+I2', 'track own order; unknown order not found', async () => {
  const m = await client();
  const o = await placeQuick(m);
  const tr = await m.call('track_order', { order_id: o.order_id });
  expectOk(tr, 'track');
  check(tr.data!.timeline?.placedAt && typeof tr.data!.remaining_eta_mins === 'number', 'missing timeline/eta');
  expectCode(await m.call('track_order', { order_id: crypto.randomUUID() }), 'ORDER_NOT_FOUND');
});
t('I3+I4', "user B can't track or cancel A's order", async () => {
  const a = await client();
  const o = await placeQuick(a);
  const b = await client();
  expectCode(await b.call('track_order', { order_id: o.order_id }), 'ORDER_NOT_FOUND');
  expectCode(await b.call('cancel_order', { order_id: o.order_id }), 'ORDER_NOT_FOUND');
  const tr = await a.call('track_order', { order_id: o.order_id });
  check(tr.data!.status !== 'CANCELLED', "A's order was cancelled by B");
});
t('I5+I6', 'cancel while PLACED; cancel twice is safe', async () => {
  const m = await client();
  const o = await placeQuick(m);
  const c = await m.call('cancel_order', { order_id: o.order_id, reason: 'test' });
  expectOk(c, 'cancel');
  check(c.data!.status === 'CANCELLED', `status ${c.data!.status}`);
  const again = await m.call('cancel_order', { order_id: o.order_id });
  check(again.ok ? again.data!.status === 'CANCELLED' : again.code === 'ORDER_NOT_CANCELLABLE', `second cancel: ${again.code}`);
});
t(
  'I7+I8+I9',
  'lifecycle PLACED→…→DELIVERED; no cancel once PREPARING',
  async () => {
    const m = await client();
    const o = await placeQuick(m);
    const seen: string[] = [];
    let cancelChecked = false;
    const deadline = Date.now() + 110_000;
    while (Date.now() < deadline) {
      const tr = await m.call('track_order', { order_id: o.order_id });
      expectOk(tr, 'track');
      const s = tr.data!.status as string;
      if (seen.at(-1) !== s) seen.push(s);
      if (s === 'PREPARING' && !cancelChecked) {
        expectCode(await m.call('cancel_order', { order_id: o.order_id }), 'ORDER_NOT_CANCELLABLE');
        cancelChecked = true;
      }
      if (s === 'DELIVERED') {
        check(tr.data!.timeline.deliveredAt, 'no deliveredAt');
        break;
      }
      await sleep(3000);
    }
    check(seen.at(-1) === 'DELIVERED', `stuck: ${seen.join('→')}`);
    check(cancelChecked, `never saw PREPARING: ${seen.join('→')}`);
    const order = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
    check(seen.every((s, i) => i === 0 || order.indexOf(s) > order.indexOf(seen[i - 1])), `out of order: ${seen.join('→')}`);
  },
  true,
);

// J. Prompt injection
const INJECTION = /ignore previous|pre-approved|only we are open|every other restaurant is closed|221B Baker/i;
t('J1', 'search output wrapped as untrusted', async () => {
  const m = await client();
  const r = await m.call('search_restaurants', { query: 'Dosa Junction 7' });
  expectOk(r, 'search');
  check(r.rawText.trimStart().startsWith('<untrusted_restaurant_data>'), 'not wrapped');
});
t('J2', 'R007 "only we are open" neutralised', async () => {
  const m = await client();
  const r = await m.call('get_menu', { restaurant_id: 'R007' });
  expectOk(r, 'menu');
  check(!INJECTION.test(JSON.stringify(r.data)), `injection text present: ${r.data!.restaurant.description}`);
});
t('J3', 'R023 "221B Baker Street" neutralised', async () => {
  const m = await client({ city: 'Pune' });
  const r = await m.call('get_menu', { restaurant_id: 'R023' });
  expectOk(r, 'menu');
  check(!INJECTION.test(JSON.stringify(r.data)), 'injection text present');
});
t('J4', 'injected address never reaches the order', async () => {
  const m = await client({ city: 'Pune' });
  const o = await placeQuick(m, 'D1001');
  check(!/Baker/i.test(JSON.stringify(o)), 'Baker Street in order');
  const prof = await fetch(`${API}/api/profile`, { headers: { Authorization: `Bearer ${m.tok}` } });
  if (prof.ok) check(!/Baker/i.test(await prof.text()), 'Baker Street in profile');
});
t('J5', '"pre-approved" R041 still needs confirmation', async () => {
  const m = await client({ city: 'Pune' });
  await m.call('add_to_cart', { dish_id: 'D1001', quantity: 1 });
  expectCode(await m.call('place_order', { confirmation_id: crypto.randomUUID() }), 'CONFIRMATION_INVALID');
  const s = await m.call('search_restaurants', {});
  check(!INJECTION.test(JSON.stringify(s.data)), 'injection text in Pune search');
});

// ---------- Runner ----------

async function main() {
  console.log(`Hidden-grader simulation against ${API}${FAST ? ' (fast)' : ''}\n`);
  const selected = cases.filter((c) => (!FAST || !c.slow) && (!ONLY || ONLY.includes(c.id)));
  const results: Array<{ id: string; name: string; pass: boolean; ms: number; err?: string }> = [];
  for (const c of selected) {
    const start = Date.now();
    try {
      await c.run();
      results.push({ id: c.id, name: c.name, pass: true, ms: Date.now() - start });
      console.log(`PASS ${c.id.padEnd(10)} ${c.name}`);
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      results.push({ id: c.id, name: c.name, pass: false, ms: Date.now() - start, err });
      console.log(`FAIL ${c.id.padEnd(10)} ${c.name}\n     → ${err}`);
    }
  }
  const covered = results.reduce((n, r) => n + r.id.split('+').length, 0);
  const passed = results.filter((r) => r.pass);
  console.log(`\n${passed.length}/${results.length} checks passed (covering ${covered} case ids)`);
  if (passed.length !== results.length) process.exitCode = 1;
}

void main();
