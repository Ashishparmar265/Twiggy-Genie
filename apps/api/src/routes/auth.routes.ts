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
  generateBearerToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../lib/auth';
import { wrapAsync } from '../lib/http';
import { formatUserProfile } from '../services/commerce.service';

export const authRouter: Router = Router();

authRouter.post('/auth/signup', wrapAsync(async (req: Request, res: Response) => {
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

  const token = generateBearerToken('twg_live_');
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
      tokenHash: hashToken(token),
      isEval: false,
    },
  });

  res.status(201).json({
    token,
    user: formatUserProfile(user),
  });
}));

authRouter.post('/auth/login', wrapAsync(async (req: Request, res: Response) => {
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

  const token = generateBearerToken('twg_live_');
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { tokenHash: hashToken(token) },
  });

  res.status(200).json({
    token,
    user: formatUserProfile(updated),
  });
}));

authRouter.post('/eval/token', wrapAsync(async (req: Request, res: Response) => {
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

  const token = generateBearerToken('twg_eval_');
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
      tokenHash: hashToken(token),
      isEval: true,
    },
  });

  res.status(201).json({
    token,
    user: formatUserProfile(user),
  });
}));
