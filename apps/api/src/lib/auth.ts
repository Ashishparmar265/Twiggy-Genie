import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma, type User } from '@twiggy/db';

export type AuthenticatedUser = User;

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      bearerToken?: string;
    }
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateBearerToken(prefix: 'twg_live_' | 'twg_eval_'): string {
  return `${prefix}${crypto.randomBytes(24).toString('base64url')}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() : null;
}

export async function resolveUserByToken(
  token: string,
): Promise<AuthenticatedUser | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  return prisma.user.findUnique({
    where: { tokenHash },
  });
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Missing or malformed Authorization: Bearer <token> header.',
      });
      return;
    }

    const user = await resolveUserByToken(token);
    if (!user) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Invalid or expired Bearer token.',
      });
      return;
    }

    req.user = user;
    req.bearerToken = token;
    next();
  } catch (err) {
    next(err);
  }
}
