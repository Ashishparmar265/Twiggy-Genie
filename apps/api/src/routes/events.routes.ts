import { Router, type Request, type Response } from 'express';
import { prisma } from '@twiggy/db';
import {
  extractBearerToken,
  requireAuth,
  resolveUserByToken,
} from '../lib/auth';
import {
  consumeSseTicket,
  createSseTicket,
  registerSseClient,
} from '../lib/events';
import { wrapAsync } from '../lib/http';
import { listUserOrders, viewCart } from '../services/commerce.service';

export const eventsRouter: Router = Router();

eventsRouter.post(
  '/events/ticket',
  requireAuth,
  (req: Request, res: Response) => {
    const ticket = createSseTicket(req.user!.id);
    res.json({ ticket, expiresInSeconds: 30 });
  },
);

eventsRouter.get('/events/stream', wrapAsync(async (req: Request, res: Response) => {
  let user = null;

  const bearer = extractBearerToken(req.headers.authorization);
  if (bearer) {
    user = await resolveUserByToken(bearer);
  } else if (typeof req.query.ticket === 'string') {
    const userId = consumeSseTicket(req.query.ticket);
    if (userId) {
      user = await prisma.user.findUnique({ where: { id: userId } });
    }
  }

  if (!user) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message:
        'Provide Authorization: Bearer <token> or a short-lived ?ticket=... from POST /api/events/ticket.',
    });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const unregister = registerSseClient(user.id, res);

  const [cart, orders] = await Promise.all([
    viewCart(user),
    listUserOrders(user),
  ]);

  res.write(
    `event: connected\ndata: ${JSON.stringify({ cart, orders })}\n\n`,
  );

  req.on('close', () => {
    unregister();
  });
}));
