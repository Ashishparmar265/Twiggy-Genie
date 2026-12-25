import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@twiggy/db';
import {
  CreateGroupOrderInputSchema,
  JoinGroupOrderInputSchema,
  SearchRestaurantsInputSchema,
  UpdateGroupItemInputSchema,
  UpsertGroupItemInputSchema,
} from '@twiggy/shared';
import {
  extractBearerToken,
  hashToken,
  requireAuth,
  resolveUserByToken,
} from '../lib/auth';
import {
  consumeGroupSseTicket,
  createGroupSseTicket,
  registerGroupSseClient,
} from '../lib/events';
import { wrapAsync } from '../lib/http';
import { createRateLimiter } from '../lib/rate-limit';
import * as groupService from '../services/group-order.service';

export const groupOrdersRouter: Router = Router();

const groupLookupRateLimiter = createRateLimiter({
  name: 'group-public',
  windowMs: 60 * 1000,
  maxRequests: 30,
});

async function requireHostGroupAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Missing Authorization: Bearer <token> header.',
    });
    return;
  }

  const user = await resolveUserByToken(token);
  if (user) {
    req.user = user;
    req.bearerToken = token;
    next();
    return;
  }

  // If a scoped guest participant token (twg_grp_...) is passed to a host-only route, reject with 403 Forbidden
  const participant = await prisma.groupParticipant.findUnique({
    where: { participantTokenHash: hashToken(token) },
    select: { id: true, isHost: true },
  });
  if (participant && !participant.isHost) {
    res.status(403).json({
      error: 'FORBIDDEN',
      message: 'Only the group order host can lock, preview, or place this order.',
    });
    return;
  }

  res.status(401).json({
    error: 'UNAUTHORIZED',
    message: 'Invalid or expired Bearer token.',
  });
}

// Host creates a new shareable group order
groupOrdersRouter.post(
  '/group-orders',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = CreateGroupOrderInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const created = await groupService.createGroupOrder(req.user!, parsed.data);
    res.status(201).json(created);
  }),
);

// Host lists their recent/active group orders
groupOrdersRouter.get(
  '/group-orders/mine',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const groups = await groupService.listHostGroupOrders(req.user!);
    res.json({ group_orders: groups });
  }),
);

// Shared-link fetch (rate-limited public read by shareCode)
groupOrdersRouter.get(
  '/group-orders/:shareCode',
  groupLookupRateLimiter,
  wrapAsync(async (req: Request, res: Response) => {
    const view = await groupService.getGroupOrderView(req.params.shareCode);
    res.json(view);
  }),
);

// Friend or logged-in user joins a group order (rate-limited against enumeration)
groupOrdersRouter.post(
  '/group-orders/:shareCode/join',
  groupLookupRateLimiter,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = JoinGroupOrderInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const bearer = extractBearerToken(req.headers.authorization);
    const loggedInUser = bearer ? await resolveUserByToken(bearer) : null;
    const joined = await groupService.joinGroupOrder(
      req.params.shareCode,
      parsed.data,
      loggedInUser,
    );
    res.status(201).json(joined);
  }),
);

// Browse open restaurants in the group's city (locked restaurant if already chosen)
groupOrdersRouter.get(
  '/group-orders/:shareCode/restaurants',
  wrapAsync(async (req: Request, res: Response) => {
    const rawSpice = req.query.spice_level;
    const parsedSpice =
      typeof rawSpice === 'string' && rawSpice.length > 0
        ? /^\d+$/.test(rawSpice)
          ? Number(rawSpice)
          : rawSpice
        : undefined;

    const parsed = SearchRestaurantsInputSchema.safeParse({
      query: typeof req.query.query === 'string' ? req.query.query : undefined,
      cuisine:
        typeof req.query.cuisine === 'string' ? req.query.cuisine : undefined,
      spice_level: parsedSpice,
    });
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const list = await groupService.searchGroupRestaurants(
      req.params.shareCode,
      parsed.data,
    );
    res.json(list);
  }),
);

groupOrdersRouter.get(
  '/group-orders/:shareCode/restaurants/:restaurantId/menu',
  wrapAsync(async (req: Request, res: Response) => {
    const menu = await groupService.getGroupRestaurantMenu(
      req.params.shareCode,
      req.params.restaurantId,
    );
    res.json(menu);
  }),
);

// Participant or Host adds/updates an item in the shared group cart
groupOrdersRouter.post(
  '/group-orders/:shareCode/items',
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = UpsertGroupItemInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const bearer = extractBearerToken(req.headers.authorization);
    const actor = await groupService.resolveGroupActor(
      req.params.shareCode,
      bearer,
    );
    const view = await groupService.upsertGroupItem(actor, parsed.data);
    res.json(view);
  }),
);

groupOrdersRouter.patch(
  '/group-orders/:shareCode/items/:itemId',
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = UpdateGroupItemInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const bearer = extractBearerToken(req.headers.authorization);
    const actor = await groupService.resolveGroupActor(
      req.params.shareCode,
      bearer,
    );
    const view = await groupService.updateGroupItemById(
      actor,
      req.params.itemId,
      parsed.data.quantity,
    );
    res.json(view);
  }),
);

groupOrdersRouter.delete(
  '/group-orders/:shareCode/items/:itemId',
  wrapAsync(async (req: Request, res: Response) => {
    const bearer = extractBearerToken(req.headers.authorization);
    const actor = await groupService.resolveGroupActor(
      req.params.shareCode,
      bearer,
    );
    const view = await groupService.updateGroupItemById(
      actor,
      req.params.itemId,
      0,
    );
    res.json(view);
  }),
);

groupOrdersRouter.post(
  '/group-orders/:shareCode/ready',
  wrapAsync(async (req: Request, res: Response) => {
    const bearer = extractBearerToken(req.headers.authorization);
    const actor = await groupService.resolveGroupActor(
      req.params.shareCode,
      bearer,
    );
    const isReady = Boolean(req.body?.is_ready);
    const view = await groupService.toggleParticipantReady(actor, isReady);
    res.json(view);
  }),
);

// Host locks or unlocks group editing
groupOrdersRouter.post(
  '/group-orders/:shareCode/lock',
  (req, res, next) => {
    void requireHostGroupAuth(req, res, next).catch(next);
  },
  wrapAsync(async (req: Request, res: Response) => {
    const locked = Boolean(req.body?.locked);
    const view = await groupService.setGroupLock(
      req.user!,
      req.params.shareCode,
      locked,
    );
    res.json(view);
  }),
);

// Host previews & places pooled group order
groupOrdersRouter.post(
  '/group-orders/:shareCode/preview',
  (req, res, next) => {
    void requireHostGroupAuth(req, res, next).catch(next);
  },
  wrapAsync(async (req: Request, res: Response) => {
    const instructions =
      typeof req.body?.delivery_instructions === 'string'
        ? req.body.delivery_instructions
        : undefined;
    const preview = await groupService.previewGroupOrder(
      req.user!,
      req.params.shareCode,
      { delivery_instructions: instructions },
    );
    res.json(preview);
  }),
);

groupOrdersRouter.post(
  '/group-orders/:shareCode/place',
  (req, res, next) => {
    void requireHostGroupAuth(req, res, next).catch(next);
  },
  wrapAsync(async (req: Request, res: Response) => {
    const confirmationId =
      typeof req.body?.confirmation_id === 'string'
        ? req.body.confirmation_id
        : '';
    if (!confirmationId) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'confirmation_id is required.',
      });
      return;
    }
    const result = await groupService.placeGroupOrder(
      req.user!,
      req.params.shareCode,
      {
        confirmation_id: confirmationId,
        high_value_confirmed: Boolean(req.body?.high_value_confirmed),
      },
    );
    res.status(201).json(result);
  }),
);

// Short-lived SSE ticket + Room stream for real-time friend sync
groupOrdersRouter.post(
  '/group-orders/:shareCode/events/ticket',
  wrapAsync(async (req: Request, res: Response) => {
    const group = await prisma.groupOrder.findFirst({
      where: { shareCode: { equals: req.params.shareCode, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!group) {
      res.status(404).json({
        error: 'ORDER_NOT_FOUND',
        message: 'Group order not found.',
      });
      return;
    }

    // Reject cross-group participant token replay (SEC-03)
    const bearer = extractBearerToken(req.headers.authorization);
    if (bearer) {
      const part = await prisma.groupParticipant.findUnique({
        where: { participantTokenHash: hashToken(bearer) },
        select: { groupOrderId: true },
      });
      if (part && part.groupOrderId !== group.id) {
        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Participant token belongs to a different group order.',
        });
        return;
      }
    }

    const ticket = createGroupSseTicket(group.id);
    res.json({ ticket, expiresInSeconds: 30 });
  }),
);

groupOrdersRouter.get(
  '/group-orders/:shareCode/stream',
  wrapAsync(async (req: Request, res: Response) => {
    const ticket =
      typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const groupIdFromTicket = ticket ? consumeGroupSseTicket(ticket) : null;

    const group = await prisma.groupOrder.findFirst({
      where: { shareCode: { equals: req.params.shareCode, mode: 'insensitive' } },
      select: { id: true, shareCode: true },
    });

    if (!group || !groupIdFromTicket || group.id !== groupIdFromTicket) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Provide a valid ?ticket=... from POST /events/ticket.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const unregister = registerGroupSseClient(group.id, res);
    const view = await groupService.getGroupOrderView(group.shareCode);

    res.write(`event: connected\ndata: ${JSON.stringify(view)}\n\n`);

    req.on('close', () => {
      unregister();
    });
  }),
);
