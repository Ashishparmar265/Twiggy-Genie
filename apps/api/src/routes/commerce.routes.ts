import { Router, type Request, type Response } from 'express';
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  GetContextualSuggestionsInputSchema,
  GetMenuInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  UpdateCartItemInputSchema,
} from '@twiggy/shared';
import { requireAuth } from '../lib/auth';
import { wrapAsync } from '../lib/http';
import * as commerce from '../services/commerce.service';

export const commerceRouter: Router = Router();

commerceRouter.get(
  '/suggestions',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = GetContextualSuggestionsInputSchema.safeParse({
      weather_override:
        typeof req.query.weather_override === 'string' &&
        req.query.weather_override.length > 0
          ? req.query.weather_override
          : undefined,
      time_slot_override:
        typeof req.query.time_slot_override === 'string' &&
        req.query.time_slot_override.length > 0
          ? req.query.time_slot_override
          : undefined,
      limit:
        typeof req.query.limit === 'string'
          ? Number(req.query.limit)
          : undefined,
    });

    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const result = await commerce.getContextualSuggestions(
      req.user!,
      parsed.data,
    );
    res.json(result);
  }),
);

commerceRouter.get(
  '/restaurants',
  requireAuth,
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
      max_price:
        typeof req.query.max_price === 'string'
          ? Number(req.query.max_price)
          : undefined,
      min_rating:
        typeof req.query.min_rating === 'string'
          ? Number(req.query.min_rating)
          : undefined,
      max_eta_mins:
        typeof req.query.max_eta_mins === 'string'
          ? Number(req.query.max_eta_mins)
          : undefined,
      spice_level: parsedSpice,
    });

    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const result = await commerce.searchRestaurants(req.user!, parsed.data);
    res.json(result);
  }),
);

commerceRouter.get(
  '/restaurants/:id/menu',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const rawSpice = req.query.spice_level;
    const parsedSpice =
      typeof rawSpice === 'string' && rawSpice.length > 0
        ? /^\d+$/.test(rawSpice)
          ? Number(rawSpice)
          : rawSpice
        : undefined;

    const parsed = GetMenuInputSchema.safeParse({
      restaurant_id: req.params.id,
      max_price:
        typeof req.query.max_price === 'string'
          ? Number(req.query.max_price)
          : undefined,
      spice_level: parsedSpice,
      include_incompatible:
        req.query.include_incompatible === 'true'
          ? true
          : req.query.include_incompatible === 'false'
            ? false
            : undefined,
    });

    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }

    const result = await commerce.getMenu(req.user!, parsed.data);
    res.json(result);
  }),
);

commerceRouter.get(
  '/cart',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const cart = await commerce.viewCart(req.user!);
    res.json(cart);
  }),
);

commerceRouter.post(
  '/cart/items',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = AddToCartInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const cart = await commerce.addToCart(req.user!, parsed.data);
    res.status(200).json(cart);
  }),
);

commerceRouter.patch(
  '/cart/items/:dishId',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = UpdateCartItemInputSchema.safeParse({
      dish_id: req.params.dishId,
      quantity: req.body?.quantity,
    });
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const cart = await commerce.updateCartItem(req.user!, parsed.data);
    res.json(cart);
  }),
);

commerceRouter.delete(
  '/cart/items/:dishId',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const cart = await commerce.removeFromCart(req.user!, {
      dish_id: req.params.dishId,
    });
    res.json(cart);
  }),
);

commerceRouter.delete(
  '/cart',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const cart = await commerce.clearCart(req.user!);
    res.json(cart);
  }),
);

commerceRouter.get(
  '/orders',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const orders = await commerce.listUserOrders(req.user!);
    res.json({ orders });
  }),
);

commerceRouter.get(
  '/orders/history',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const summary = await commerce.getOrderHistorySummary(req.user!);
    res.json(summary);
  }),
);

commerceRouter.post(
  '/orders/preview',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = PreviewOrderInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const preview = await commerce.previewOrder(req.user!, parsed.data);
    res.json(preview);
  }),
);

commerceRouter.post(
  '/orders',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = PlaceOrderInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const order = await commerce.placeOrder(req.user!, parsed.data);
    res.status(201).json(order);
  }),
);

commerceRouter.get(
  '/orders/:id',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const order = await commerce.trackOrder(req.user!, {
      order_id: req.params.id,
    });
    res.json(order);
  }),
);

commerceRouter.post(
  '/orders/:id/cancel',
  requireAuth,
  wrapAsync(async (req: Request, res: Response) => {
    const parsed = CancelOrderInputSchema.safeParse({
      order_id: req.params.id,
      reason: req.body?.reason,
    });
    if (!parsed.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        details: parsed.error.flatten(),
      });
      return;
    }
    const order = await commerce.cancelOrder(req.user!, parsed.data);
    res.json(order);
  }),
);
