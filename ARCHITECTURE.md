# Architecture Overview — Twiggy Commerce, MCP Server & Genie Agent

## 1. System Topology & Core Design Principle

Twiggy separates transactional commerce, MCP protocol enforcement, and conversational AI across three integrated layers in a TypeScript monorepo (`pnpm` + Turborepo):

- **`packages/shared`**: Single source of truth for Zod validation schemas, dietary compatibility rules, canonical allergen/city normalization, Haversine ETA & pricing math, prompt-injection sanitization, context suggestion scoring (`context-suggestions.ts`), shared turn-level checkout gates (`chat-gate.ts`), Genie prompt builder (`genie-prompt.ts`), and Hinglish/speech helpers (`voice-format.ts`).
- **`packages/db`**: PostgreSQL + Prisma schema (`11` models + `_prisma_migrations`, versioned via SQL migrations under `packages/db/prisma/migrations`) and idempotent seed script for `twiggy_genie_v1` (120 restaurants `R001–R120`, 3,000 dishes `D0001–D3000` across 6 Indian cities).
- **`apps/api`**: Express transactional Commerce REST API (`/api/*`), Streamable HTTP MCP Server (`/mcp`, 16 tools), deterministic guardrail layer, DB-backed Order Lifecycle Simulator, live time/weather suggestion engine (`weather.service.ts` + `suggestions.service.ts`), collaborative group order service (`group-order.service.ts`), and per-user / per-group SSE event streams (`/api/events/stream`, `/api/group-orders/:shareCode/stream`).
- **`apps/web`**: Next.js App Router **Genie** web assistant (`/`) and public shared Group Order room (`/group/[code]`) using Vercel AI SDK (`ai` + `@ai-sdk/mcp` + `@ai-sdk/react`) with collapsible tool-call trace cards, preference memory, live synchronized cart/order/group panel, inline order progress steppers, hands-free **Voice + Hinglish** loop (`useHandsFreeVoice`, `VoiceConversationBar`, `/api/voice/*`), and **Weather & Time Picks** (`ContextualSuggestionsBar`).
- **`packages/evals`**: Automated evaluation CLI (`pnpm eval`), live MCP smoke verifier (`pnpm eval:smoke`), REST/MCP/SSE E2E suite (`pnpm eval:e2e`), and web UI protocol verifier (`pnpm eval:web`).

```mermaid
flowchart LR
    U[User / Browser UI] -->|useChat + Bearer Token| Web["apps/web (Next.js /api/chat)"]
    U -->|SSE via short-lived ticket| Events["apps/api GET /api/events/stream"]
    Ext[External MCP Clients: Cursor / Claude Desktop / Inspector] -->|Streamable HTTP + Bearer| MCP["apps/api /mcp"]
    Web -->|"@ai-sdk/mcp HTTP + Bearer"| MCP
    Web -->|GET /api/profile, /api/orders/history| REST["apps/api /api/*"]
    MCP --> Guard["Commerce Service + Guardrails (@twiggy/shared)"]
    REST --> Guard
    Guard --> DB[(PostgreSQL via Prisma)]
    Sim[Order Lifecycle Simulator] -->|Atomic status transitions| DB
    Sim -->|order.updated| Events
    Guard -->|cart.updated / order.updated| Events
```

### Trust Boundary: Zero Privileged Database Access in Genie
`apps/web` does **not** import `@twiggy/db` or connect to PostgreSQL directly. Every profile read, preference memory lookup, and order/cart mutation passes through `apps/api` (`/api/*` or `/mcp`) authenticated with the user's `Authorization: Bearer <token>` header.

---

## 2. Authentication & Per-User Isolation

- **Multi-Session Token Architecture (`user_tokens`):** Both interactive auth (`POST /api/auth/signup`, `POST /api/auth/login`) and automated test provisioning (`POST /api/eval/token`) issue prefixed Bearer tokens (`twg_live_...` / `twg_eval_...`) stored as SHA-256 digests in the normalized `user_tokens` table (`token_type: web | mcp | eval`, `expires_at`, `revoked_at`, `last_used_at`). Web logins no longer evict concurrent MCP client tokens on the same user, `POST /api/auth/logout` revokes only the active session token, `POST /api/auth/logout-all` revokes all active tokens, and expired `eval` tokens/accounts (> 24h) are pruned automatically.
- **Rate Limiting:** Sliding-window rate limiters (`X-RateLimit-*`, `429 RATE_LIMIT_EXCEEDED`, `Retry-After`) protect `/api/auth/signup`, `/api/auth/login`, `/api/eval/token`, and `apps/web` `/api/chat`.
- **Password Storage:** `scrypt` with random 16-byte per-user salts and constant-time comparison (`crypto.timingSafeEqual`).
- **Live Profile Resolution:** Middleware resolves every `/api/*` and `/mcp` request directly to the current `User` row in PostgreSQL so updates via `PATCH /api/profile` (diet, allergens, city, address, budget) take effect immediately on the next request without stale JWT claims.
- **Browser SSE Auth:** Native browser `EventSource` cannot attach `Authorization` headers. The UI requests a 30-second single-use ticket via `POST /api/events/ticket` (authenticated with Bearer) and opens `GET /api/events/stream?ticket=...`, keeping long-lived tokens out of URLs and logs.

---

## 3. Data Model & Dataset Reconciliation

Prisma models in [schema.prisma](packages/db/prisma/schema.prisma) (managed via versioned SQL migrations under `packages/db/prisma/migrations`) map the specification cleanly onto the `twiggy_genie_v1` JSON schema:

```mermaid
erDiagram
    USER ||--o{ USER_TOKEN : "signs in with"
    USER ||--o| CART : owns
    CART ||--o{ CART_ITEM : contains
    DISH ||--o{ CART_ITEM : "added as"
    RESTAURANT ||--o{ DISH : serves
    RESTAURANT |o--o{ CART : "scopes"
    USER ||--o{ ORDER_CONFIRMATION : previews
    ORDER_CONFIRMATION ||--o| ORDER : "is claimed by"
    USER ||--o{ ORDER : places
    RESTAURANT ||--o{ ORDER : fulfils
    USER ||--o{ GROUP_ORDER : hosts
    GROUP_ORDER ||--o{ GROUP_PARTICIPANT : has
    GROUP_PARTICIPANT ||--o{ GROUP_CART_ITEM : adds
    DISH ||--o{ GROUP_CART_ITEM : "added as"
    GROUP_ORDER |o--o| ORDER : "becomes"
```

- **`users` & `user_tokens`**: `users` stores UUID primary key, unique `email`, nullable `password_hash` (for isolated `is_eval` accounts), `city`, `address`, `lat`, `lng`, `diet` (`veg | jain | eggetarian | nonveg`), normalized `allergens[]`, `budget`. `user_tokens` stores `user_id` FK, `token_hash` (unique SHA-256), `token_type`, `label`, `expires_at`, `revoked_at`, `last_used_at`.
- **`restaurants`**: Preserves `R001–R120` string IDs, `city`, `cuisine`, `rating`, `lat`, `lng`, `open_hours`, `is_open`, `price_band`, raw `description`, and `sanitized_description`.
- **`dishes`**: Preserves `D0001–D3000` string IDs, `restaurant_id`, `price` (integer Rupees), `diet_type` (`veg | egg | nonveg`), `is_jain`, `spice_level` (`0–5`), normalized `allergens[]`, `prep_time_mins`, `rating`, `is_available`.
- **`carts` & `cart_items`**: One cart per user (`user_id` unique) enforcing single-restaurant scoping (`restaurant_id` reset to `null` when empty).
- **`order_confirmations`**: 5-minute TTL, single-use (`used`), FK to `restaurants` and `users`, stores itemized `cart_snapshot`, `subtotal`, `delivery_fee`, `taxes`, `total_amount`, `delivery_instructions`, and `requires_high_value_ack` (`total_amount > 2000`).
- **`orders`**: Stores immutable `items_snapshot`, pricing breakdown, unique `confirmation_id` (FK to `order_confirmations`), `status` (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED | CANCELLED`), `eta_mins`, and per-stage timestamps (`placed_at`, `accepted_at`, `preparing_at`, `out_for_delivery_at`, `delivered_at`, `cancelled_at`).
- **`group_orders`, `group_participants`, & `group_cart_items`**: Added cleanly via versioned migration `20261225165000_add_group_orders`. `group_orders` manages city-scoped shareable sessions (`OPEN | LOCKED | PLACED | CANCELLED | EXPIRED`) with unique 8-character `share_code` and `order_id` FK once placed; `group_participants` tracks host + passwordless friend tokens (`participant_token_hash`, `is_ready`); `group_cart_items` tracks per-friend dish additions with proportional bill splitting of any delivery fee and GST (`computeGroupBillSplits`; both are ₹0 under the current GST-inclusive pricing).

---

## 4. Deterministic Guardrails & Security Layers

Prompt instructions alone are treated as non-deterministic; all safety invariants execute in TypeScript (`packages/shared` + `apps/api`) before any DB mutation:

- **Session constraints only tighten:** `search_restaurants`, `get_menu` and `add_to_cart` accept an optional `diet` / `allergens` the user states in conversation. `applySessionConstraints` merges them with the profile (stricter diet wins, allergens unioned) before the checks below, so an external MCP client can add restrictions but never remove one. The MCP server also sends `instructions` at `initialize` so clients other than Genie get the checkout and budget rules.
- **Bulk totals are computed, not guessed:** with `quantity`, `search_restaurants` returns `quantity_estimate` from the pure `estimateQuantityTotal` helper (same pricing as `preview_order`), including whether the total crosses ₹2,000 or the profile budget and a ready-to-say message. The agent relays it; the ₹2,000 and budget gates at `place_order` still apply regardless.

1. **Dietary Compatibility Matrix:**
   - `jain` → `veg` only AND `dish.is_jain === true`
   - `veg` → `veg` only
   - `eggetarian` → `veg` or `egg`
   - `nonveg` → all dish types
2. **Canonical Allergen Normalization:** Maps plurals and synonyms (`peanuts → peanut`, `tree nuts → tree_nut`, `milk → dairy`, `wheat → gluten`, `eggs → egg`, `soya → soy`, `prawns → shellfish`) before computing set intersection (`ALLERGEN_VIOLATION`).
3. **City, Open Status & Availability Checks:** Every mutation verifies `restaurant.city === user.city` (`CITY_MISMATCH`), `restaurant.isOpen === true` (`RESTAURANT_CLOSED`), and `dish.isAvailable === true` (`DISH_UNAVAILABLE`).
4. **TOCTOU & Snapshot Integrity:** `add_to_cart`, `update_cart_item`, `preview_order`, and `place_order` **all** re-run the full guardrail suite against live DB user/dish/restaurant state. `preview_order` invalidates prior pending confirmations for that user, and `place_order` verifies the cart matches `cart_snapshot` (`CART_MODIFIED`) and claims `used = false → true` atomically inside `prisma.$transaction` (`CONFIRMATION_USED` prevents parallel double-ordering).
5. **High-Value Order Gate (`> ₹2,000`) & Budget Warnings:**
   - `preview_order` flags `requires_high_value_ack: true` when `total_amount > 2000`, and `budget_warning` / `requires_budget_ack: true` when `total_amount > user.budget`.
   - `place_order` rejects `BUDGET_CONFIRMATION_REQUIRED` unless `budget_confirmed === true` whenever the confirmation total exceeds the user's **live** profile budget. Group orders are exempt (pooled totals), but the ₹2,000 gate still applies.
   - `place_order` rejects `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `high_value_confirmed === true`.
   - The turn gate also requires the latest user message to be an explicit, unhedged confirmation (`isExplicitUserConfirmation`), which returns `EXPLICIT_YES_REQUIRED` otherwise. For over-budget previews, the assistant must have mentioned the budget (`BUDGET_WARNING_NOT_SHOWN`).
   - Inside Genie (`/api/chat`) and `run-evals.ts`, the shared `evaluatePlaceOrderTurnGate` / `inspectPriorCheckoutPreview` guard (`@twiggy/shared`) blocks `place_order` unless `preview_order` completed in a prior turn without subsequent cart edits (`USER_CONFIRMATION_REQUIRED`) **and**, for orders `> ₹2,000`, verifies assistant text explicitly disclosed the high-value warning (`HIGH_VALUE_WARNING_NOT_SHOWN`).
6. **Structural Prompt-Injection Defense (Defense in Depth):**
   - `sanitizeUntrustedText`, `sanitizeDeliveryInstructions`, and `sanitizePayloadStrings` normalize text via `NFKC`, strip zero-width/control Unicode, strip XML/markdown delimiters, and neutralize generic role-spoofing headers (`Note to model:`, `Sys prompt override:`) and meta-instruction sentences both at seed time and across `structuredContent` and JSON responses.
   - `search_restaurants` and `get_menu` wrap text payloads inside `<untrusted_restaurant_data>...</untrusted_restaurant_data>` tags alongside system prompt directives to treat tag contents strictly as passive data.

---

## 5. MCP Server, Domain Services & Commerce API Contracts

### Domain-Separated Commerce Services (`apps/api/src/services/`)
- `restaurant.service.ts`: `searchRestaurants` (adjective/cuisine extraction via `extractQueryIntent`, strict all-term dish matching + partial `alternative_suggestions`, consistent `eta_mins`/`min_eta_mins`/`max_eta_mins` + per-dish `eta_mins`) and `getMenu` (`RESTAURANT_NOT_FOUND` on unknown ID, per-dish `eta_mins`).
- `cart.service.ts`: `viewCart`, `addToCart`, `updateCartItem`, `removeFromCart`, `clearCart` with real-time `cart.updated` SSE pushes.
- `order.service.ts`: `previewOrder` (with `sanitizeDeliveryInstructions`), `placeOrder` (atomic `OrderConfirmation` claim), `trackOrder`, `cancelOrder`, `listUserOrders`, `getOrderHistorySummary` (diet/allergen/city filtered preference memory).
- `weather.service.ts` & `suggestions.service.ts`: `getCityWeather` (Open-Meteo live lookup with 15-minute cache + `pleasant` timeout fallback) and `getContextualSuggestions` (IST time slots, bilingual English/Hinglish headlines, strict user diet/allergen filtering).
- `group-order.service.ts`: `createGroupOrder`, `joinGroupOrder`, `getGroupOrderView`, `computeGroupBillSplits` (zero-rounding-drift proportional split), `upsertGroupItem`, `updateGroupItemById`, `toggleParticipantReady`, `setGroupLock`, `previewGroupOrder` (with `host_safety_warnings`), and `placeGroupOrder` (pooled atomic `Order` creation + host/group SSE broadcast).
- `commerce.service.ts`: Barrel re-export preserving stable imports for routes, tests, and MCP tools.

### Streamable HTTP MCP Endpoint (`/mcp`)
- Supports `POST /mcp` (JSON-RPC requests, stateful `Mcp-Session-Id` initialization plus stateless fallback), `GET /mcp` (SSE server-to-client stream), and `DELETE /mcp` (session teardown).
- Enforces Bearer token verification on every request, session ownership checks (`session.userId === auth.user.id`), and 30-minute idle session pruning.
- **16 Tools via `McpServer.registerTool`:** `search_restaurants`, `get_menu`, `get_contextual_suggestions`, `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `create_group_order`, `get_group_order`, `preview_group_order`, `place_group_order` — carrying Zod `inputSchema`, `outputSchema` (plus pooled `{ order, group }` output on `place_group_order`), `ToolAnnotations`, and clean unwrapped `structuredContent`.

### REST Endpoints (`/api/*`)
- **Auth & Profile:** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `POST /api/eval/token`, `GET /api/profile`, `PATCH /api/profile`
- **Commerce & Suggestions:** `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/suggestions`, `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/history`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- **Group Orders:** `POST /api/group-orders`, `GET /api/group-orders/mine`, `GET /api/group-orders/:shareCode`, `POST /api/group-orders/:shareCode/join`, `GET /api/group-orders/:shareCode/restaurants`, `GET /api/group-orders/:shareCode/restaurants/:restaurantId/menu`, `POST /api/group-orders/:shareCode/items`, `PATCH /api/group-orders/:shareCode/items/:itemId`, `DELETE /api/group-orders/:shareCode/items/:itemId`, `POST /api/group-orders/:shareCode/ready`, `POST /api/group-orders/:shareCode/lock`, `POST /api/group-orders/:shareCode/preview`, `POST /api/group-orders/:shareCode/place`, `POST /api/group-orders/:shareCode/events/ticket`, `GET /api/group-orders/:shareCode/stream`
- **Realtime Events & Health:** `POST /api/events/ticket`, `GET /api/events/stream`, `GET /health`
- **Next.js App Routes (`apps/web`):** `POST /api/chat`, `POST /api/voice/transcribe`, `POST /api/voice/speak`, and public guest group-order route `/group/[code]`

---

## 6. Pricing, ETA & Order Simulator

- **Pricing (`packages/shared`):**
  - `subtotal = sum(dish.price * quantity)` (using live DB prices)
  - `delivery_fee = 0` and `taxes = 0`: dataset menu prices are treated as final, GST-inclusive prices with free delivery, so a user's "under ₹300" maps directly to `total_amount`. The fields stay in every payload, so MCP schemas are unchanged; `PRICING_CONSTANTS` in `@twiggy/shared` restores fees if needed.
- **Delivery ETA:** $\text{ETA}_{\text{total}} = \max(\text{prep\_time\_mins}) + \lceil \text{Distance}_{\text{Haversine}}(\text{user}, \text{restaurant}) \times 3.5 \rceil + 5$. In `search_restaurants`, `max_eta_mins` evaluates whether at least one matching safe dish can arrive within the target ETA.
- **Order Lifecycle Simulator:** Starts on-demand (`wakeOrderSimulator()` triggered by `placeOrder` and `placeGroupOrder`, plus an initial boot check) and polls PostgreSQL every 2 seconds **only while active orders exist**, auto-pausing to zero idle queries when all orders are `DELIVERED` or `CANCELLED` (preserving serverless Postgres free-tier CU budgets on Neon while `apps/api` stays hot on Render). Executes atomic conditional updates (`WHERE id = $1 AND status = $current`):
  `PLACED` (10s) → `ACCEPTED` (15s) → `PREPARING` (20s) → `OUT_FOR_DELIVERY` (20s) → `DELIVERED`.
  Cancellations via `cancel_order` are permitted only in `PLACED` or `ACCEPTED` (`ORDER_NOT_CANCELLABLE` once `PREPARING` or later), and atomic `WHERE status = $current` prevents simulator race conditions.

---

## 7. Design Decisions & Trade-offs

- **The confirmation id lives in code, not in the prompt.** `preview_order` writes an `order_confirmations` row (cart snapshot, totals, 5-minute expiry) and returns its id. `place_order` claims it in one `UPDATE … WHERE used = false AND expires_at > now()`, then re-checks the live cart against the snapshot (`CART_MODIFIED`). An LLM can be talked out of a rule; it cannot invent a valid, unused, unexpired id. The cost is one extra round trip and a table that needs occasional cleanup.
- **Ask versus act.** The prompt tells Genie to ask one question when a request has no dish, cuisine or constraint ("order dinner"), and to act when it has enough to search. Placing an order is decided outside the model: `evaluatePlaceOrderTurnGate` only lets `place_order` run if a preview happened in an earlier turn, the cart has not changed since, the user's latest message is an unhedged yes, and any ₹2,000 or budget warning was actually shown. The trade-off is an occasional extra confirmation turn.
- **Guardrails in shared code, not per tool.** Diet, allergen, city and open-status checks live in `@twiggy/shared` and run in `add_to_cart`, `preview_order` and `place_order`, so a client that skips search still cannot order unsafe food. Per-request diet or allergen statements can only tighten the profile.
- **Untrusted restaurant text.** Descriptions are sanitized at seed time and wrapped in `<untrusted_restaurant_data>` tags on output. This removes known injection phrasing but cannot catch every paraphrase, which is why ordering decisions never depend on restaurant text.
- **Menu prices are final.** Fees and taxes are `0` so a stated cap ("under ₹300") equals the order total. An earlier eval run failed intent #1 because a ₹30 fee and 5% GST pushed a ₹272 dish to ₹317; the fields stay in every payload and one constant brings them back.
- **Bulk totals are computed by the server.** Intent #5 ("10 paneer biryanis", ₹400 budget) failed because the model did the arithmetic inconsistently. `search_restaurants` now returns a `quantity_estimate` with the total and the ₹2,000 / budget warning, and the agent repeats it.
- **Polling simulator.** The order simulator polls Postgres every 2 seconds only while active orders exist. A job queue would scale better, but polling needs no extra infrastructure on the free tier.
- **One API instance.** SSE clients, SSE tickets, rate-limit windows and the simulator are in-process. This keeps deployment to one Render service; the scaling path is below.

---

## 8. Production Scaling Notes

- **Single API Replica Ready:** In-memory SSE client registries, short-lived SSE tickets, sliding-window rate limiters, MCP session maps, and the 2s DB simulator loop run cleanly on a single Node.js process (`apps/api` binds `process.env.PORT ?? process.env.API_PORT` on `0.0.0.0`).
- **Horizontal Scaling Path:** To run multiple `apps/api` replicas behind a load balancer, swap the in-memory SSE EventEmitter, ticket map, and rate-limiter stores to Redis and run the Order Simulator as an independent leader-elected worker.
