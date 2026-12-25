import { Router, type Request, type Response } from 'express';
import { prisma } from '@twiggy/db';
import {
  getCityDefaults,
  normalizeAllergens,
  normalizeCity,
  UpdateProfileSchema,
} from '@twiggy/shared';
import { requireAuth } from '../lib/auth';
import { emitUserEvent } from '../lib/events';
import { wrapAsync } from '../lib/http';
import { formatUserProfile, viewCart } from '../services/commerce.service';

export const profileRouter: Router = Router();

profileRouter.get('/profile', requireAuth, (req: Request, res: Response) => {
  res.json({ user: formatUserProfile(req.user!) });
});

profileRouter.patch('/profile', requireAuth, wrapAsync(async (req: Request, res: Response) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      details: parsed.error.flatten(),
    });
    return;
  }

  const currentUser = req.user!;
  const patch: Record<string, unknown> = {};

  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.diet !== undefined) patch.diet = parsed.data.diet;
  if (parsed.data.budget !== undefined) patch.budget = parsed.data.budget;
  if (parsed.data.allergens !== undefined) {
    patch.allergens = normalizeAllergens(parsed.data.allergens);
  }

  let cityChanged = false;
  if (parsed.data.city !== undefined) {
    const cityDefaults = getCityDefaults(parsed.data.city);
    if (!cityDefaults) {
      res.status(400).json({
        error: 'UNSUPPORTED_CITY',
        message: `City "${parsed.data.city}" is not supported.`,
      });
      return;
    }
    cityChanged = normalizeCity(currentUser.city) !== cityDefaults.city;
    patch.city = cityDefaults.city;
    if (cityChanged && parsed.data.lat === undefined && parsed.data.lng === undefined) {
      patch.lat = cityDefaults.lat;
      patch.lng = cityDefaults.lng;
      if (parsed.data.address === undefined) {
        patch.address = cityDefaults.address;
      }
    }
  }

  if (parsed.data.address !== undefined) patch.address = parsed.data.address;
  if (parsed.data.lat !== undefined) patch.lat = parsed.data.lat;
  if (parsed.data.lng !== undefined) patch.lng = parsed.data.lng;

  const updatedUser = await prisma.user.update({
    where: { id: currentUser.id },
    data: patch,
  });

  // If the user switched city, clear any active cart from the previous city
  if (cityChanged) {
    const cart = await prisma.cart.findUnique({
      where: { userId: currentUser.id },
    });
    if (cart) {
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.update({
        where: { id: cart.id },
        data: { restaurantId: null },
      });
    }
  }

  const cartSummary = await viewCart(updatedUser);
  emitUserEvent(updatedUser.id, 'cart.updated', cartSummary);

  res.json({ user: formatUserProfile(updatedUser) });
}));
