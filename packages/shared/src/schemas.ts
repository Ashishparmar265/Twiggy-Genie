import { z } from 'zod';
import { DIET_TYPES, SUPPORTED_CITIES } from './constants';

export const DietSchema = z.enum(DIET_TYPES);

export const CitySchema = z
  .string()
  .min(1)
  .describe(`Supported city (${SUPPORTED_CITIES.join(', ')})`);

export const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(100).optional(),
  city: CitySchema.default('Bengaluru'),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().int().positive().max(100000).default(500),
});

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  city: CitySchema.optional(),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().max(100000).optional(),
});

export const EvalTokenSchema = z.object({
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string()).default([]),
  city: CitySchema.default('Bengaluru'),
  budget: z.number().int().positive().max(100000).default(500),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const SpiceFilterSchema = z.union([
  z.number().int().min(0).max(5),
  z.enum(['none', 'mild', 'medium', 'hot', 'spicy']),
]);

export const SearchRestaurantsInputSchema = z.object({
  query: z
    .string()
    .optional()
    .describe('Optional search query matching restaurant name, cuisine, or dish name'),
  cuisine: z.string().optional().describe('Optional cuisine filter'),
  max_price: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum dish price in Rupees'),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_mins: z.number().int().positive().optional(),
  spice_level: SpiceFilterSchema.optional().describe(
    'Spice preference: none (0), mild (0-2), medium (2-3), hot/spicy (3-5), or 0-5',
  ),
});

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().min(1).describe('Restaurant ID (e.g., R001)'),
  max_price: z.number().int().positive().optional(),
  spice_level: SpiceFilterSchema.optional(),
  include_incompatible: z
    .boolean()
    .optional()
    .default(false)
    .describe('Set true only if you need to see diet/allergen-blocked dishes with reasons'),
});

export const AddToCartInputSchema = z.object({
  dish_id: z.string().min(1).describe('Dish ID (e.g., D0001)'),
  quantity: z.number().int().min(1).max(50).describe('Quantity >= 1'),
  mode: z
    .enum(['add', 'set'])
    .optional()
    .default('add')
    .describe('add increments existing quantity; set overwrites quantity'),
  replace_cart: z
    .boolean()
    .optional()
    .default(false)
    .describe('If true, clears an existing cart from another restaurant first'),
});

export const UpdateCartItemInputSchema = z.object({
  dish_id: z.string().min(1).describe('Dish ID in cart'),
  quantity: z
    .number()
    .int()
    .min(0)
    .max(50)
    .describe('New quantity (0 removes the item from cart)'),
});

export const RemoveFromCartInputSchema = z.object({
  dish_id: z.string().min(1).describe('Dish ID to remove from cart'),
});

export const ClearCartInputSchema = z.object({});

export const ViewCartInputSchema = z.object({});

export const PreviewOrderInputSchema = z.object({
  delivery_instructions: z.string().max(300).optional(),
});

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().uuid(),
  high_value_confirmed: z.boolean().optional(),
});

export const TrackOrderInputSchema = z.object({
  order_id: z.string().uuid(),
});

export const CancelOrderInputSchema = z.object({
  order_id: z.string().uuid(),
  reason: z.string().max(300).optional(),
});
