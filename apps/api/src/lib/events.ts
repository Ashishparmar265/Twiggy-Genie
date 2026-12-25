import crypto from 'node:crypto';
import type { Response } from 'express';

interface SseClient {
  id: string;
  res: Response;
}

interface SseTicket {
  userId: string;
  expiresAt: number;
}

const clientsByUser = new Map<string, Set<SseClient>>();
const sseTickets = new Map<string, SseTicket>();

function pruneExpiredTickets(now = Date.now()): void {
  for (const [key, value] of sseTickets.entries()) {
    if (value.expiresAt <= now) {
      sseTickets.delete(key);
    }
  }
}

export function createSseTicket(userId: string, ttlMs = 30_000): string {
  pruneExpiredTickets();
  const ticket = crypto.randomBytes(20).toString('base64url');
  sseTickets.set(ticket, {
    userId,
    expiresAt: Date.now() + ttlMs,
  });
  return ticket;
}

export function consumeSseTicket(ticket: string): string | null {
  const entry = sseTickets.get(ticket);
  if (!entry) return null;
  sseTickets.delete(ticket);
  if (Date.now() > entry.expiresAt) return null;
  return entry.userId;
}

export function registerSseClient(userId: string, res: Response): () => void {
  const client: SseClient = {
    id: crypto.randomUUID(),
    res,
  };

  let set = clientsByUser.get(userId);
  if (!set) {
    set = new Set();
    clientsByUser.set(userId, set);
  }
  set.add(client);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      // Ignore write error; close handler will clean up
    }
  }, 20_000);

  return () => {
    clearInterval(heartbeat);
    const current = clientsByUser.get(userId);
    if (current) {
      current.delete(client);
      if (current.size === 0) {
        clientsByUser.delete(userId);
      }
    }
  };
}

export function emitUserEvent(
  userId: string,
  event: 'cart.updated' | 'order.updated' | 'connected',
  payload: unknown,
): void {
  const clients = clientsByUser.get(userId);
  if (!clients || clients.size === 0) return;

  const formatted = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    try {
      client.res.write(formatted);
    } catch {
      // Dead socket cleaned on close
    }
  }
}
