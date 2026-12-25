import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma, type TokenType, type User, type UserToken } from '@twiggy/db';

export type AuthenticatedUser = User;

export const TOKEN_TTL_MS: Record<TokenType, number> = {
  web: 30 * 24 * 60 * 60 * 1000,
  mcp: 30 * 24 * 60 * 60 * 1000,
  eval: 24 * 60 * 60 * 1000,
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      bearerToken?: string;
      tokenId?: string;
      tokenHash?: string;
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

export async function createUserToken(
  userId: string,
  options: { tokenType: TokenType; label?: string },
): Promise<{ token: string; tokenRecord: UserToken }> {
  const prefix = options.tokenType === 'eval' ? 'twg_eval_' : 'twg_live_';
  const token = generateBearerToken(prefix);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS[options.tokenType]);

  const tokenRecord = await prisma.userToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      tokenType: options.tokenType,
      label: options.label ?? null,
      expiresAt,
    },
  });

  return { token, tokenRecord };
}

export async function resolveUserToken(
  token: string,
): Promise<(UserToken & { user: AuthenticatedUser }) | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const now = new Date();

  const record = await prisma.userToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!record || record.revokedAt !== null || record.expiresAt <= now) {
    return null;
  }

  if (
    !record.lastUsedAt ||
    now.getTime() - record.lastUsedAt.getTime() > 5 * 60 * 1000
  ) {
    void prisma.userToken
      .update({
        where: { id: record.id },
        data: { lastUsedAt: now },
      })
      .catch(() => {});
  }

  return record;
}

export async function resolveUserByToken(
  token: string,
): Promise<AuthenticatedUser | null> {
  const record = await resolveUserToken(token);
  return record?.user ?? null;
}

export async function revokeTokenByHash(tokenHash: string): Promise<boolean> {
  const result = await prisma.userToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}

export async function revokeAllUserTokens(userId: string): Promise<number> {
  const result = await prisma.userToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

let lastEvalPruneAt = 0;

export async function pruneExpiredEvalRecords(): Promise<void> {
  const now = Date.now();
  if (now - lastEvalPruneAt < 10 * 60 * 1000) {
    return;
  }
  lastEvalPruneAt = now;

  const nowDate = new Date(now);
  const cutoff24h = new Date(now - TOKEN_TTL_MS.eval);

  await prisma.userToken.deleteMany({
    where: {
      tokenType: 'eval',
      OR: [
        { expiresAt: { lt: nowDate } },
        { revokedAt: { not: null, lt: cutoff24h } },
      ],
    },
  });

  await prisma.user.deleteMany({
    where: {
      isEval: true,
      createdAt: { lt: cutoff24h },
      tokens: {
        none: {
          revokedAt: null,
          expiresAt: { gt: nowDate },
        },
      },
      orders: { none: {} },
    },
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

    const record = await resolveUserToken(token);
    if (!record) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Invalid, revoked, or expired Bearer token.',
      });
      return;
    }

    req.user = record.user;
    req.bearerToken = token;
    req.tokenId = record.id;
    req.tokenHash = record.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}
