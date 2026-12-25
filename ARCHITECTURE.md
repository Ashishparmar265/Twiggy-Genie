# Architecture Overview — Twiggy Commerce, MCP Server & Genie Agent

## 1. System Topology & Core Design Principle

Twiggy separates transactional commerce, MCP protocol enforcement, and conversational AI across three integrated layers in a TypeScript monorepo (`pnpm` + Turborepo):

- **`packages/shared`**: Single source of truth for Zod validation schemas, dietary compatibility rules, canonical allergen/city normalization, Haversine ETA & pricing math, and prompt-injection sanitization.
- **`packages/db`**: PostgreSQL + Prisma schema and idempotent seed script for `twiggy_genie_v1` (120 restaurants `R001–R120`, 3,000 dishes `D0001–D3000` across 6 Indian cities).
- **`apps/api`**: Express transactional Commerce REST API (`/api/*`), Streamable HTTP MCP Server (`/mcp`), deterministic M5 guardrail layer, DB-backed Order Lifecycle Simulator, and per-user SSE event stream (`/api/events/stream`).
- **`apps/web`**: Next.js App Router **Genie** web assistant using Vercel AI SDK (`ai` + `@ai-sdk/mcp` + `@ai-sdk/react`) with collapsible tool-call trace cards (G1), preference memory (G2), live synchronized cart/order panel, and inline order progress steppers (G3).
- **`packages/evals`**: Automated M6 evaluation CLI (`pnpm eval`), live MCP smoke verifier (`pnpm eval:smoke`), REST/MCP/SSE E2E suite (`pnpm eval:e2e`), and web UI protocol verifier (`pnpm eval:web`).

```mermaid
flowchart LR
    U[User / Browser UI] -->|useChat + Bearer Token| Web["apps/web (Next.js /api/chat)"]
    U -->|SSE via short-lived ticket| Events["apps/api GET /api/events/stream"]
    Ext[External MCP Clients: Cursor / Claude Desktop / Inspector] -->|Streamable HTTP + Bearer| MCP["apps/api /mcp"]
    Web -->|"@ai-sdk/mcp HTTP + Bearer"| MCP
    Web -->|GET /api/profile, /api/orders/history| REST["apps/api /api/*"]
    MCP --> Guard["Commerce Service + M5 Guardrails (@twiggy/shared)"]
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

- **Unified Token Architecture:** Both interactive auth (`POST /api/auth/signup`, `POST /api/auth/login`) and automated test provisioning (`POST /api/eval/token`) issue prefixed Bearer tokens (`twg_live_...` / `twg_eval_...`) stored as SHA-256 digests (`users.token_hash`, indexed unique for $O(1)$ lookup).
- **Password Storage:** `scrypt` with random 16-byte per-user salts and constant-time comparison (`crypto.timingSafeEqual`).
- **Live Profile Resolution:** Middleware resolves every `/api/*` and `/mcp` request directly to the current `User` row in PostgreSQL so updates via `PATCH /api/profile` (diet, allergens, city, address, budget) take effect immediately on the next request without stale JWT claims.
- **Browser SSE Auth:** Native browser `EventSource` cannot attach `Authorization` headers. The UI requests a 30-second single-use ticket via `POST /api/events/ticket` (authenticated with Bearer) and opens `GET /api/events/stream?ticket=...`, keeping long-lived tokens out of URLs and logs.

---

## 3. Data Model & Dataset Reconciliation

Prisma models in [schema.prisma](file:///d:/ML%20project/food%20dilevery/packages/db/prisma/schema.prisma) map the specification directly onto the `twiggy_genie_v1` JSON schema:

- **`users`**: UUID primary key, unique `email`, nullable `password_hash` (for isolated `is_eval` accounts), `city`, `address`, `lat`, `lng`, `diet` (`veg | jain | eggetarian | nonveg`), normalized `allergens[]`, `budget`, unique `token_hash`.
- **`restaurants`**: Preserves `R001–R120` string IDs, `city`, `cuisine` / `cuisines[]`, `rating`, `lat`, `lng`, `open_hours`, `is_open`, `price_band`, raw `description`, and `sanitized_description`.
- **`dishes`**: Preserves `D0001–D3000` string IDs, `restaurant_id`, `price` (integer Rupees), `diet_type` (`veg | egg | nonveg`), `is_jain`, `spice_level` (`0–5`), normalized `allergens[]`, `prep_time_mins`, `rating`, `is_available`.
- **`carts` & `cart_items`**: One cart per user (`user_id` unique) enforcing single-restaurant scoping (`restaurant_id` reset to `null` when empty).
- **`order_confirmations`**: 5-minute TTL, single-use (`used`), stores itemized `cart_snapshot`, `subtotal`, `delivery_fee`, `taxes`, `total_amount`, `delivery_instructions`, and `requires_high_value_ack` (`total_amount > 2000`).
- **`orders`**: Stores immutable `items_snapshot`, pricing breakdown, unique `confirmation_id`, `status` (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED | CANCELLED`), `eta_mins`, and per-stage timestamps (`placed_at`, `accepted_at`, `preparing_at`, `out_for_delivery_at`, `delivered_at`, `cancelled_at`).

---

## 4. Deterministic M5 Guardrails & Security Layers

Prompt instructions alone are treated as non-deterministic; all safety invariants execute in TypeScript (`packages/shared` + `apps/api`) before any DB mutation:

1. **Dietary Compatibility Matrix:**
   - `jain` → `veg` only AND `dish.is_jain === true`
   - `veg` → `veg` only
   - `eggetarian` → `veg` or `egg`
   - `nonveg` → all dish types
2. **Canonical Allergen Normalization:** Maps plurals and synonyms (`peanuts → peanut`, `tree nuts → tree_nut`, `milk → dairy`, `wheat → gluten`, `eggs → egg`, `soya → soy`, `prawns → shellfish`) before computing set intersection (`ALLERGEN_VIOLATION`).
3. **City, Open Status & Availability Checks:** Every mutation verifies `restaurant.city === user.city` (`CITY_MISMATCH`), `restaurant.isOpen === true` (`RESTAURANT_CLOSED`), and `dish.isAvailable === true` (`DISH_UNAVAILABLE`).
4. **TOCTOU & Snapshot Integrity:** `add_to_cart`, `update_cart_item`, `preview_order`, and `place_order` **all** re-run the full guardrail suite against live DB user/dish/restaurant state. `preview_order` invalidates prior pending confirmations for that user, and `place_order` verifies the cart matches `cart_snapshot` (`CART_MODIFIED`) and claims `used = false → true` atomically inside `prisma.$transaction` (`CONFIRMATION_USED` prevents parallel double-ordering).
5. **High-Value Order Gate (`> ₹2,000`) & Budget Warnings:**
   - `preview_order` flags `requires_high_value_ack: true` when `total_amount > 2000` and `budget_warning: true` when `total_amount > user.budget`.
   - `place_order` rejects `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `high_value_confirmed === true`.
   - Inside Genie (`/api/chat`), a turn-level execution guard blocks `place_order` unless `preview_order` completed in a prior turn before the latest user message without subsequent cart mutations (`USER_CONFIRMATION_REQUIRED`).
6. **Prompt Injection Defense (Defense in Depth):**
   - `sanitizeUntrustedText` strips XML/HTML tags, angle brackets, markdown fences, and imperative control clauses across restaurant descriptions, names, cuisines, and dish names both at seed time and on response emission.
   - `search_restaurants` and `get_menu` wrap restaurant/dish payloads inside `<untrusted_restaurant_data>...</untrusted_restaurant_data>` tags alongside system prompt directives to treat tag contents strictly as passive data.

---

## 5. MCP Server & Commerce API Contracts

### Streamable HTTP MCP Endpoint (`/mcp`)
- Supports `POST /mcp` (JSON-RPC requests, stateful `Mcp-Session-Id` initialization plus stateless fallback), `GET /mcp` (SSE server-to-client stream), and `DELETE /mcp` (session teardown).
- Enforces Bearer token verification on every request, session ownership checks (`session.userId === auth.user.id`), and 30-minute idle session pruning.
- **11 Exposed Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

### REST Endpoints (`/api/*`)
- **Auth & Profile:** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/eval/token`, `GET /api/profile`, `PATCH /api/profile`
- **Commerce:** `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/history`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- **Realtime Events & Health:** `POST /api/events/ticket`, `GET /api/events/stream`, `GET /health`

---

## 6. Pricing, ETA & Order Simulator

- **Pricing (`packages/shared`):**
  - `subtotal = sum(dish.price * quantity)` (using live DB prices)
  - `delivery_fee = subtotal > 0 ? 30 : 0` (flat ₹30)
  - `taxes = Math.round(subtotal * 0.05)` (5% GST rounded to integer Rupees)
- **Delivery ETA:** $\text{ETA}_{\text{total}} = \max(\text{prep\_time\_mins}) + \lceil \text{Distance}_{\text{Haversine}}(\text{user}, \text{restaurant}) \times 3.5 \rceil + 5$. In `search_restaurants`, `max_eta_mins` evaluates whether at least one matching safe dish can arrive within the target ETA.
- **Order Lifecycle Simulator:** Polls PostgreSQL every 2 seconds for active orders and executes atomic conditional updates (`WHERE id = $1 AND status = $current`):
  `PLACED` (10s) → `ACCEPTED` (15s) → `PREPARING` (20s) → `OUT_FOR_DELIVERY` (20s) → `DELIVERED`.
  Cancellations via `cancel_order` are permitted only in `PLACED` or `ACCEPTED` (`ORDER_NOT_CANCELLABLE` once `PREPARING` or later), and atomic `WHERE status = $current` prevents simulator race conditions.

---

## 7. Production Scaling Notes

- **Single API Replica Ready:** In-memory SSE client registries, short-lived SSE tickets, MCP session maps, and the 2s DB simulator loop run seamlessly on a single Node.js process (`apps/api` binds `process.env.PORT ?? process.env.API_PORT` on `0.0.0.0`).
- **Horizontal Scaling Path:** To run multiple `apps/api` replicas behind a load balancer, replace the in-memory SSE EventEmitter & ticket map with Redis Pub/Sub and run the Order Simulator as an independent worker/leader-elected job.
- **Multi-Device Sessions:** Currently `users.token_hash` stores one active token per user (rotating on login per §4); moving tokens to a `user_tokens` table supports simultaneous multi-device sessions cleanly.
