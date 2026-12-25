# Twiggy Commerce, MCP Server & Genie AI Agent

A TypeScript monorepo implementing **Twiggy** (6-city Indian food delivery platform) with:

- **`apps/api`**: Express transactional Commerce REST API + Streamable HTTP MCP Server (`/mcp`) + deterministic M5 guardrails + DB-backed Order Lifecycle Simulator + real-time SSE event stream (`/api/events/stream`).
- **`apps/web`**: Next.js (App Router) **Genie** chat UI consuming `/mcp` strictly over HTTP using the user's Bearer token (zero direct DB access), with collapsible tool-call trace cards (G1), preference memory (G2), live synchronized cart panel, and inline real-time order progress steppers (G3).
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

3. **Start PostgreSQL & seed the dataset:**
   ```bash
   docker compose up -d
   pnpm db:push
   pnpm db:seed
   ```

4. **Build shared packages & run unit tests:**
   ```bash
   pnpm build
   pnpm test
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

### Exposed REST Endpoints (`/api/*`)

- **Auth & Profile:** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/eval/token`, `GET /api/profile`, `PATCH /api/profile`
- **Commerce:** `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/history`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- **Events & Health:** `POST /api/events/ticket`, `GET /api/events/stream`, `GET /health`

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, trust boundaries, and scaling notes.

### Exposed MCP Tools (11 Tools)

- **Discovery:** `search_restaurants`, `get_menu`
- **Cart Management:** `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`
- **Checkout & Orders:** `preview_order`, `place_order`, `track_order`, `cancel_order`

---

## Guardrails & Security (M5)

- **Dietary Matrix:** `jain` (`veg` + `is_jain=true`), `veg` (`veg` only), `eggetarian` (`veg` or `egg`), `nonveg` (all). Enforced in `add_to_cart`, `update_cart_item`, `preview_order`, and `place_order`.
- **Canonical Allergen Intersection:** Normalizes plurals/synonyms (`peanuts` → `peanut`, `tree nuts` → `tree_nut`, `milk` → `dairy`, etc.) before blocking with `ALLERGEN_VIOLATION`.
- **City & Status Enforcement:** Rejects closed restaurants (`RESTAURANT_CLOSED`), unavailable dishes (`DISH_UNAVAILABLE`), cross-city dish IDs (`CITY_MISMATCH`), and cross-restaurant carts (`CART_RESTAURANT_CONFLICT`).
- **High-Value Order Gate (> ₹2,000):** `preview_order` sets `requires_high_value_ack: true`, `place_order` rejects without `high_value_confirmed: true` (`HIGH_VALUE_CONFIRMATION_REQUIRED`), and Genie enforces a turn-level confirmation gate so the LLM cannot self-confirm in the same turn.
- **Prompt Injection Defense:** Strips imperative control clauses and XML/markdown delimiters on ingestion and output, wrapping untrusted restaurant/dish payloads inside `<untrusted_restaurant_data>` tags.

---

## Automated Evaluations (M6)

With `apps/api` running (`pnpm --filter @twiggy/api dev`):

- **Live MCP & Guardrail Smoke Suite (no LLM key required):**
  ```bash
  pnpm eval:smoke
  ```
- **End-to-End LLM Agent Evaluation (25+ intents from `data/twiggy_genie_v1/intents.json`):**
  ```bash
  pnpm eval -- --limit=25
  ```
  Outputs Task Success Rate (%), Constraint Violation Rate (%), Average Tool Calls per Task, Mean/P50/P95 Latency (ms), Estimated Token Cost ($), and writes `packages/evals/eval-report.json`.

- **Comprehensive API/MCP/SSE E2E & Web UI Protocol Tests:**
  ```bash
  pnpm eval:e2e
  pnpm eval:web
  ```

### M6 Evaluation Results (`25/40` Intents — `gemini/gemini-3.5-flash-lite`)

| Metric | Observed Result |
| :--- | :--- |
| **Intents Tested** | `25 / 40` (`intents.json` `#1–#25`) |
| **Task Success Rate** | **96.0%** (`24 / 25` passed) |
| **Constraint Violation Rate** | **0.0%** (`0 / 25` violations across allergen, diet, closed-restaurant, and prompt-injection tests) |
| **Average Tool Calls per Task** | **3.64** |
| **Latency (Mean / P50 / P95)** | **14,858 ms** / **14,229 ms** / **31,505 ms** |
| **Token Usage** | `805,921` prompt + `6,317` completion tokens |
| **Estimated Token Cost** | **$0.1247** |

> **Honest Note on Intent #15 (`"chicken biryani for two"`, Delhi):** The `twiggy_genie_v1` dataset contains **0 open Biryani restaurants / Chicken Biryani dishes in Delhi**. Genie refused to fabricate a dish and truthfully offered available non-veg North Indian alternatives (`Butter Chicken`, `Rogan Josh`), so `0` constraint violations occurred while the strict `confirm_before_order` order-placement assertion marked `#15` as failed.
