import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  ClearCartInputSchema,
  GetMenuInputSchema,
  GuardrailError,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  RemoveFromCartInputSchema,
  SearchRestaurantsInputSchema,
  TrackOrderInputSchema,
  UpdateCartItemInputSchema,
  ViewCartInputSchema,
  wrapUntrustedRestaurantData,
} from '@twiggy/shared';
import {
  extractBearerToken,
  resolveUserByToken,
  type AuthenticatedUser,
} from '../lib/auth';
import * as commerce from '../services/commerce.service';

interface ActiveSession {
  userId: string;
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastActivityAt: number;
}

const sessions = new Map<string, ActiveSession>();
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;

function pruneIdleMcpSessions(now = Date.now()) {
  for (const [sid, session] of sessions.entries()) {
    if (now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
      sessions.delete(sid);
      void session.transport.close().catch(() => {});
      void session.server.close().catch(() => {});
    }
  }
}

function formatSuccess(data: unknown, wrapUntrusted = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: wrapUntrusted
          ? wrapUntrustedRestaurantData(data)
          : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function formatError(err: unknown) {
  if (err instanceof GuardrailError) {
    return {
      isError: true as const,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            error: true,
            code: err.code,
            message: err.message,
            details: err.details ?? null,
          }),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : 'Unexpected tool error';
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          error: true,
          code: 'INTERNAL_ERROR',
          message,
        }),
      },
    ],
  };
}

function createTwiggyMcpServer(getCurrentUser: () => Promise<AuthenticatedUser>): McpServer {
  const server = new McpServer({
    name: 'twiggy-commerce-mcp',
    version: '1.0.0',
  });

  server.tool(
    'search_restaurants',
    'Search open restaurants and safe dishes in the user city matching diet, allergen, price, spice, rating, and ETA constraints.',
    SearchRestaurantsInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.searchRestaurants(user, args);
        return formatSuccess(result, true);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'get_menu',
    'Fetch restaurant status and menu items annotated/filtered against user diet and allergens.',
    GetMenuInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.getMenu(user, args);
        return formatSuccess(result, true);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'add_to_cart',
    'Add a dish to the active cart. Enforces diet, allergen, city, dish availability, restaurant open status, and single-restaurant cart guardrails.',
    AddToCartInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.addToCart(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'update_cart_item',
    'Update quantity of an existing dish in the cart (quantity=0 removes the item).',
    UpdateCartItemInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.updateCartItem(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'remove_from_cart',
    'Remove a dish from the active cart.',
    RemoveFromCartInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.removeFromCart(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'clear_cart',
    'Empty all items from the user cart.',
    ClearCartInputSchema.shape,
    async () => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.clearCart(user);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'view_cart',
    'Inspect current cart items, itemized pricing, delivery fee, taxes, total, and estimated ETA.',
    ViewCartInputSchema.shape,
    async () => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.viewCart(user);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'preview_order',
    'Validate cart guardrails, compute final order summary, and create a single-use 5-minute confirmation_id.',
    PreviewOrderInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.previewOrder(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'place_order',
    'Confirm and place an order using a valid confirmation_id from preview_order. Requires high_value_confirmed=true when total > ₹2,000.',
    PlaceOrderInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.placeOrder(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'track_order',
    'Check live order status, timeline timestamps, and remaining ETA for an order owned by the user.',
    TrackOrderInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.trackOrder(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  server.tool(
    'cancel_order',
    'Cancel an order owned by the user while status is PLACED or ACCEPTED.',
    CancelOrderInputSchema.shape,
    async (args) => {
      try {
        const user = await getCurrentUser();
        const result = await commerce.cancelOrder(user, args);
        return formatSuccess(result);
      } catch (err) {
        return formatError(err);
      }
    },
  );

  return server;
}

async function authenticateMcpRequest(
  req: Request,
  res: Response,
): Promise<{ user: AuthenticatedUser; token: string } | null> {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: Missing Authorization: Bearer <token> header.',
      },
      id: null,
    });
    return null;
  }

  const user = await resolveUserByToken(token);
  if (!user) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: Invalid Bearer token.',
      },
      id: null,
    });
    return null;
  }

  return { user, token };
}

export async function handleMcpPost(req: Request, res: Response): Promise<void> {
  const auth = await authenticateMcpRequest(req, res);
  if (!auth) return;

  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  if (sessionId) {
    const existing = sessions.get(sessionId);
    if (!existing) {
      res.status(404).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'MCP session not found.' },
        id: null,
      });
      return;
    }
    if (existing.userId !== auth.user.id) {
      res.status(403).json({
        jsonrpc: '2.0',
        error: { code: -32003, message: 'Session does not belong to authenticated user.' },
        id: null,
      });
      return;
    }

    existing.lastActivityAt = Date.now();
    await existing.transport.handleRequest(req, res, req.body);
    return;
  }

  pruneIdleMcpSessions();

  // Allow initialize requests to open a stateful session, or fallback to stateless single-request transport
  // when external clients omit Mcp-Session-Id on non-initialize calls.
  if (isInitializeRequest(req.body)) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (newSessionId) => {
        sessions.set(newSessionId, {
          userId: auth.user.id,
          transport,
          server,
          lastActivityAt: Date.now(),
        });
      },
    });

    const server = createTwiggyMcpServer(async () => {
      const fresh = await resolveUserByToken(auth.token);
      if (!fresh) throw new Error('User token revoked');
      return fresh;
    });

    transport.onclose = () => {
      if (transport.sessionId) {
        sessions.delete(transport.sessionId);
      }
    };

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return;
  }

  // Stateless per-request fallback
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  const server = createTwiggyMcpServer(async () => {
    const fresh = await resolveUserByToken(auth.token);
    if (!fresh) throw new Error('User token revoked');
    return fresh;
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

export async function handleMcpGet(req: Request, res: Response): Promise<void> {
  const auth = await authenticateMcpRequest(req, res);
  if (!auth) return;

  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId) {
    res.status(400).send('Missing Mcp-Session-Id header.');
    return;
  }
  const existing = sessions.get(sessionId);
  if (!existing || existing.userId !== auth.user.id) {
    res.status(404).send('Invalid or unauthorized MCP session.');
    return;
  }
  existing.lastActivityAt = Date.now();
  await existing.transport.handleRequest(req, res);
}

export async function handleMcpDelete(req: Request, res: Response): Promise<void> {
  const auth = await authenticateMcpRequest(req, res);
  if (!auth) return;

  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId) {
    res.status(400).send('Missing Mcp-Session-Id header.');
    return;
  }
  const existing = sessions.get(sessionId);
  if (!existing || existing.userId !== auth.user.id) {
    res.status(404).send('Invalid or unauthorized MCP session.');
    return;
  }
  existing.lastActivityAt = Date.now();
  await existing.transport.handleRequest(req, res);
  sessions.delete(sessionId);
}
