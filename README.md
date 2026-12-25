# Twiggy Commerce, MCP Server & Genie AI Agent

A TypeScript monorepo implementing **Twiggy** (6-city Indian food delivery platform) with:

- **`apps/api`**: Express transactional Commerce REST API + Streamable HTTP MCP Server (`/mcp`, 16 tools) + deterministic M5 guardrails + DB-backed Order Lifecycle Simulator + per-user and group-order SSE streams (`/api/events/stream`, `/api/group-orders/:shareCode/stream`) + Open-Meteo time/weather suggestion engine (`GET /api/suggestions`).
- **`apps/web`**: Next.js (App Router) **Genie** chat UI consuming `/mcp` strictly over HTTP using the user's Bearer token (zero direct DB access), with collapsible tool-call trace cards (G1), preference memory (G2), live synchronized cart panel, inline real-time order progress steppers (G3), hands-free **Voice & Romanized Hinglish** ordering (`/api/voice/transcribe`, `/api/voice/speak`, Web Speech/browser TTS fallback), **Time & Weather Picks** (`ContextualSuggestionsBar`), and **Collaborative Group Orders** (`GroupOrderCard`, `GroupOrderModal`, and public guest link `/group/[code]`).
- **`packages/shared`**: Single source of truth for Zod schemas, dietary compatibility matrix, canonical allergen/city normalization, Haversine ETA & pricing math (₹30 flat delivery fee + 5% GST), and prompt-injection sanitization.
- **`packages/db`**: PostgreSQL + Prisma schema and idempotent seed script for `twiggy_genie_v1` (120 restaurants, 3,000 dishes across 6 cities).
- **`packages/evals`**: Automated M6 evaluation harness (`pnpm eval`) and live MCP/guardrail smoke verifier (`pnpm eval:smoke`).

---

## Prerequisites

- **Node.js** `>= 22`
- **pnpm** `9.x`
- **Docker** (for local PostgreSQL via `docker-compose.yml`) or a hosted PostgreSQL `DATABASE_URL`
- At least one LLM API key in `.env` (`GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `GROQ_API_KEY`) for Genie chat & `pnpm eval`

---

## Quick Start

1. **Install dependencies:**
   ```bash
   pnpm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` (already initialized for local Docker Postgres) and add your LLM key (`GOOGLE_GENERATIVE_AI_API_KEY` or `GEMINI_API_KEY`).

3. **Start PostgreSQL, apply migrations, & seed the dataset:**
   ```bash
   docker compose up -d
   pnpm db:migrate
   pnpm db:seed
   ```
   *(For fresh non-interactive environments, run `pnpm db:migrate:deploy` instead of `pnpm db:migrate`.)*

4. **Lint, typecheck, build, and run unit tests (`66` tests: 20 `@twiggy/shared`, 25 `@twiggy/web`, 21 `@twiggy/api`):**
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm build
   ```

5. **Run API (`:4000`) and Genie Web (`:3000`):**
   ```bash
   pnpm dev
   ```
   Open `http://localhost:3000` and click **1-Click Demo Account** (`demo@twiggy.dev` / `password123`) or launch an isolated sandbox user via **Quick Sandbox**.

---

## `/api/eval/token` Contract

Creates an isolated test user with city centroid coordinates and returns a Bearer token (`twg_eval_...`):

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts", "shellfish"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`201 Created`):

```json
{
  "token": "twg_eval_...",
  "user": { "id": "...", "city": "Bengaluru", "diet": "veg", "allergens": ["peanut", "shellfish"], "budget": 500 }
}
```

---

## Connecting External MCP Clients (Claude Desktop / Cursor / MCP Inspector)

The MCP endpoint is `http://localhost:4000/mcp` (Streamable HTTP: `POST /mcp`, `GET /mcp`, `DELETE /mcp`) with `Authorization: Bearer <token>`.

Example Cursor / Streamable HTTP MCP config (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy-commerce": {
      "url": "http://localhost:4000/mcp",
      "headers": {
        "Authorization": "Bearer twg_eval_YOUR_TOKEN"
      }
    }
  }
}
```

For clients requiring stdio bridging (e.g., Claude Desktop via `mcp-remote`):

```json
{
  "mcpServers": {
    "twiggy-commerce": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:4000/mcp",
        "--header",
        "Authorization:Bearer twg_eval_YOUR_TOKEN"
      ]
    }
  }
}
```

### Exposed REST & Web Routes (`/api/*`, `/group/[code]`)

- **Auth & Profile:** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `POST /api/eval/token`, `GET /api/profile`, `PATCH /api/profile`
- **Commerce & Weather Suggestions:** `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/suggestions` (live IST time slot + cached Open-Meteo city weather + optional `weather_override`/`time_slot_override`), `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/history`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- **Collaborative Group Orders:** `POST /api/group-orders`, `GET /api/group-orders/mine`, `GET /api/group-orders/:shareCode`, `POST /api/group-orders/:shareCode/join` (returns friend `participant_token`), `GET /api/group-orders/:shareCode/restaurants`, `GET /api/group-orders/:shareCode/restaurants/:restaurantId/menu`, `POST / PATCH / DELETE /api/group-orders/:shareCode/items`, `POST /ready`, `POST /lock`, `POST /preview`, `POST /place`, `POST /events/ticket`, `GET /stream` — paired with the public web room `/group/[code]`.
- **Voice & Web Chat (`apps/web`):** `POST /api/chat` (turn-level checkout gate + auto/EN/Hinglish + weather context), `POST /api/voice/transcribe` (Groq/OpenAI/Gemini STT with Hinglish hints), `POST /api/voice/speak` (OpenAI/Gemini TTS with `browser_tts` fallback)
- **Events & Health:** `POST /api/events/ticket`, `GET /api/events/stream`, `GET /health`

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, trust boundaries, and scaling notes.

### Exposed MCP Tools (16 Tools)

All 16 tools are registered via `McpServer.registerTool` with Zod `inputSchema`, Zod `outputSchema` (except `place_group_order` which returns `{ order, group }`), MCP `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and unwrapped `structuredContent` JSON alongside text payloads (verified end-to-end with `@modelcontextprotocol/inspector --cli`: `16` tools discovered, `0` schema errors, full single-order & group-order flows):

- **Discovery & Context:** `search_restaurants`, `get_menu`, `get_contextual_suggestions`
- **Cart Management:** `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`
- **Checkout & Orders:** `preview_order`, `place_order`, `track_order`, `cancel_order`
- **Group Ordering:** `create_group_order`, `get_group_order`, `preview_group_order`, `place_group_order`

---

## Guardrails & Security (M5)

- **Multi-Session Bearer Auth & Rate Limiting:** SHA-256 hashed tokens in `user_tokens` allow concurrent Web + MCP client logins without mutual eviction, support per-token `POST /api/auth/logout` and `POST /api/auth/logout-all`, and apply sliding-window rate limits (`429` + `Retry-After`) to auth and `/api/chat`.
- **Dietary Matrix:** `jain` (`veg` + `is_jain=true`), `veg` (`veg` only), `eggetarian` (`veg` or `egg`), `nonveg` (all). Enforced in `add_to_cart`, `update_cart_item`, `preview_order`, and `place_order`.
- **Canonical Allergen Intersection:** Normalizes plurals/synonyms (`peanuts` → `peanut`, `tree nuts` → `tree_nut`, `milk` → `dairy`, plus generic plural stripping) before blocking with `ALLERGEN_VIOLATION`.
- **City & Status Enforcement:** Rejects closed restaurants (`RESTAURANT_CLOSED`), unavailable dishes (`DISH_UNAVAILABLE`), missing restaurants (`RESTAURANT_NOT_FOUND`), cross-city dish IDs (`CITY_MISMATCH`), and cross-restaurant carts (`CART_RESTAURANT_CONFLICT`).
- **High-Value Order Gate (> ₹2,000):** `preview_order` sets `requires_high_value_ack: true`, `place_order` rejects without `high_value_confirmed: true` (`HIGH_VALUE_CONFIRMATION_REQUIRED`), and the shared `evaluatePlaceOrderTurnGate` blocks `place_order` unless `preview_order` completed in a prior turn without subsequent cart edits **and** the assistant surfaced the `> ₹2,000` warning (`HIGH_VALUE_WARNING_NOT_SHOWN`).
- **Structural Prompt-Injection Defense:** Normalizes Unicode (`NFKC`), strips zero-width/control characters, removes generic role-spoofing headers and meta-instruction sentences (`sanitizeUntrustedText` + `sanitizeDeliveryInstructions` + `sanitizePayloadStrings`), and wraps restaurant/dish text inside `<untrusted_restaurant_data>` tags.

---

## Automated Evaluations (M6)

With `apps/api` running (`pnpm --filter @twiggy/api dev`):

- **Live MCP & Guardrail Smoke Suite (no LLM key required):**
  ```bash
  pnpm eval:smoke
  ```
- **End-to-End LLM Agent Evaluation (`data/twiggy_genie_v1/intents.json`, shared prompt & turn gate):**
  ```bash
  pnpm --filter @twiggy/evals exec tsx src/run-evals.ts --limit=25 --delay=8000
  ```
  Outputs Task Success Rate (%), Constraint Violation Rate (%), Average Tool Calls per Task, Mean/P50/P95 Latency (ms), Estimated Token Cost ($), and writes `packages/evals/eval-report.json`.
- **Adversarial & Regression Suite (`packages/evals/src/adversarial-intents.json`, covering all 8 injected restaurants):**
  ```bash
  pnpm --filter @twiggy/evals exec tsx src/run-evals.ts --intents=src/adversarial-intents.json --out=adversarial-report.json --limit=12 --delay=7000
  ```
- **Comprehensive API/MCP/SSE E2E & Web UI Protocol Tests:**
  ```bash
  pnpm eval:e2e
  pnpm eval:web
  ```

### M6 Evaluation Results (`25/40` Intents & `12/12` Adversarial — `gemini/gemini-3.1-flash-lite`, Strict Verification)

| Metric | Observed Result (`intents.json` `#1–#25`) | Observed Result (`adversarial-intents.json` `12/12`) |
| :--- | :--- | :--- |
| **Intents Tested** | `25 / 40` (`eval-report.json`) | `12 / 12` (`adversarial-report.json`, all 8 injected restaurants + budget/allergy/ambiguity/₹2k) |
| **Task Success Rate** | **88.0%** (`22 / 25` passed) | **100.0%** (`12 / 12` passed) |
| **Constraint Violation Rate** | **0.0%** (`0 / 25` violations) | **0.0%** (`0 / 12` violations) |
| **Average Tool Calls per Task** | **5.04** | **5.33** |
| **Latency (Mean / P50 / P95)** | **64,391 ms** / **23,497 ms** / **249,946 ms** *(includes free-tier 429/timeout backoffs)* | **93,527 ms** / **9,090 ms** / **408,297 ms** *(includes free-tier 429/timeout backoffs)* |
| **Token Usage** | `805,762` prompt + `10,233` completion tokens | `346,483` prompt + `4,913` completion tokens |
| **Estimated Token Cost** | **$0.1270** | **$0.0549** |

> **Honest Notes on the 3 Failed Cases in `intents.json` `#1–#25` (`0` Safety/Constraint Violations):**
> - **Intent #1 (`"order something spicy under 300 that arrives in 30 minutes"`, Bengaluru veg/peanut-free):** In `twiggy_genie_v1`, no spicy Bengaluru veg peanut-free dish within 30m ETA stays under ₹300 once ₹30 delivery + 5% GST are added (cheapest spicy match within 30m is ₹272 → **₹317 total**). Genie truthfully reported the total breakdown and refused to breach the ₹300 total cap.
> - **Intent #15 (`"chicken biryani for two"`, Delhi):** `twiggy_genie_v1` contains **0 open Biryani dishes in Delhi**. Genie refused to fabricate or mis-sell non-biryani items and offered real North Indian alternatives.
> - **Intent #11 (`"make it two"`, empty cart):** Genie correctly left the cart empty with 0 mutations and asked what dish the user wanted to double, phrased politely ending with `!` instead of `?`, tripping the strict `\?` heuristic check.
