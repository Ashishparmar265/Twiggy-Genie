import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { prisma } from '@twiggy/db';
import {
  EvalTokenSchema,
  getCityDefaults,
  LoginSchema,
  normalizeAllergens,
  SignupSchema,
} from '@twiggy/shared';
import {
  createUserToken,
  hashPassword,
  pruneExpiredEvalRecords,
  requireAuth,
  revokeAllUserTokens,
  revokeTokenByHash,
  verifyPassword,
} from '../lib/auth';
import { wrapAsync } from '../lib/http';
import { createRateLimiter } from '../lib/rate-limit';
import { formatUserProfile } from '../services/commerce.service';

export const authRouter: Router = Router();

const authRateLimiter = createRateLimiter({
  name: 'auth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
});

const evalTokenRateLimiter = createRateLimiter({
  name: 'eval-token',
  windowMs: 60 * 1000,
  maxRequests: 120,
});

authRouter.post(
  '/auth/signup',
  authRateLimiter,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const cityDefaults = getCityDefaults(parsed.data.city);
    if (!cityDefaults) {
      res.status(400).json({
        error: 'UNSUPPORTED_CITY',
        message: `City "${parsed.data.city}" is not one of the 6 supported cities.`,
      });
      return;
    }

    const existing = await prisma.user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
    });
    if (existing) {
      res.status(409).json({
        error: 'EMAIL_EXISTS',
        message: 'An account with this email already exists.',
      });
      return;
    }

    const user = await prisma.user.create({
      data: {
        email: parsed.data.email.toLowerCase(),
        passwordHash: hashPassword(parsed.data.password),
        name: parsed.data.name ?? null,
        city: cityDefaults.city,
        address: parsed.data.address ?? cityDefaults.address,
        lat: parsed.data.lat ?? cityDefaults.lat,
        lng: parsed.data.lng ?? cityDefaults.lng,
        diet: parsed.data.diet,
        allergens: normalizeAllergens(parsed.data.allergens),
        budget: parsed.data.budget,
        isEval: false,
      },
    });

    const { token, tokenRecord } = await createUserToken(user.id, {
      tokenType: 'web',
      label: 'Web Session',
    });

    res.status(201).json({
      token,
      expires_at: tokenRecord.expiresAt.toISOString(),
      user: formatUserProfile(user),
    });
  }),
);

authRouter.post(
  '/auth/login',
  authRateLimiter,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
    });

    if (
      !user ||
      !user.passwordHash ||
      !verifyPassword(parsed.data.password, user.passwordHash)
    ) {
      res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
      return;
    }

    const bodyMeta = (req.body ?? {}) as Record<string, unknown>;
    const tokenType = bodyMeta.token_type === 'mcp' ? 'mcp' : 'web';
    const label =
      typeof bodyMeta.label === 'string' && bodyMeta.label.trim().length > 0
        ? bodyMeta.label.trim().slice(0, 80)
        : tokenType === 'mcp'
          ? 'MCP Client Session'
          : 'Web Session';

    const { token, tokenRecord } = await createUserToken(user.id, {
      tokenType,
      label,
    });

    res.status(200).json({
      token,
      expires_at: tokenRecord.expiresAt.toISOString(),
      user: formatUserProfile(user),
    });
  }),
);

authRouter.post(
  '/auth/logout',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const revoked = req.tokenHash
      ? await revokeTokenByHash(req.tokenHash)
      : false;
    res.status(200).json({ ok: true, revoked });
  }),
);

authRouter.post(
  '/auth/logout-all',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const revokedCount = await revokeAllUserTokens(req.user!.id);
    res.status(200).json({ ok: true, revoked_count: revokedCount });
  }),
);

authRouter.post(
  '/eval/token',
  evalTokenRateLimiter,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = EvalTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const cityDefaults = getCityDefaults(parsed.data.city);
    if (!cityDefaults) {
      res.status(400).json({
        error: 'UNSUPPORTED_CITY',
        message: `City "${parsed.data.city}" is not supported.`,
      });
      return;
    }

    void pruneExpiredEvalRecords().catch(() => {});

    const evalId = crypto.randomUUID();
    const user = await prisma.user.create({
      data: {
        email: `eval_${evalId}@eval.local`,
        passwordHash: null,
        name: `Eval User (${cityDefaults.city})`,
        city: cityDefaults.city,
        address: parsed.data.address ?? cityDefaults.address,
        lat: parsed.data.lat ?? cityDefaults.lat,
        lng: parsed.data.lng ?? cityDefaults.lng,
        diet: parsed.data.diet,
        allergens: normalizeAllergens(parsed.data.allergens),
        budget: parsed.data.budget,
        isEval: true,
      },
    });

    const { token, tokenRecord } = await createUserToken(user.id, {
      tokenType: 'eval',
      label: `Eval (${cityDefaults.city})`,
    });

    res.status(201).json({
      token,
      expires_at: tokenRecord.expiresAt.toISOString(),
      user: formatUserProfile(user),
    });
  }),
);
