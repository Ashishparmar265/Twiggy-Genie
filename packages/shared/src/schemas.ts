import { z } from 'zod';
import { DIET_TYPES, ORDER_STATUSES, SUPPORTED_CITIES } from './constants';
import { TIME_SLOTS, WEATHER_CONDITIONS } from './context-suggestions';
import { normalizeDiet } from './normalization';

// Accepts "Veg", "vegetarian", "non-veg", "egg"… and stores the canonical value.
// Unknown strings fall through unchanged so the enum reports them.
export const DietSchema = z.preprocess(
  (value) => (typeof value === 'string' ? (normalizeDiet(value) ?? value) : value),
  z.enum(DIET_TYPES),
);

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

/**
 * Constraints the user states in conversation ("I'm vegetarian, no peanuts"). They are
 * merged with the stored profile and can only tighten it: the stricter diet wins and
 * allergens are added, never removed.
 */
const SessionConstraintFields = {
  diet: DietSchema.optional().describe(
    "Diet the user stated in this conversation (veg, jain, eggetarian, nonveg). Only tightens the profile diet; never loosens it.",
  ),
  allergens: z
    .array(z.string())
    .optional()
    .describe(
      'Allergens the user stated in this conversation (e.g. ["peanut"]). Added to the profile allergens; never removes any.',
    ),
};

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
  quantity: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe(
      "How many portions the user wants (e.g. 10 for 'order 10 biryanis', 2 for 'for two'); used to estimate the order total.",
    ),
  ...SessionConstraintFields,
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
  ...SessionConstraintFields,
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
  ...SessionConstraintFields,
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
  high_value_confirmed: z
    .boolean()
    .optional()
    .describe('Must be true when preview_order returned requires_high_value_ack (total > ₹2,000) and the user re-confirmed'),
  budget_confirmed: z
    .boolean()
    .optional()
    .describe("Must be true when preview_order returned requires_budget_ack (total above the user's profile budget) and the user agreed to exceed it"),
});

export const TrackOrderInputSchema = z.object({
  order_id: z.string().uuid(),
});

export const CancelOrderInputSchema = z.object({
  order_id: z.string().uuid(),
  reason: z.string().max(300).optional(),
});

// MCP Output Schemas (used by McpServer.registerTool for structuredContent validation)
export const DishSummaryOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number(),
  diet_type: z.string(),
  is_jain: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  prep_time_mins: z.number(),
  eta_mins: z.number(),
  rating: z.number(),
  total_for_quantity: z
    .number()
    .optional()
    .describe('Order total for the requested quantity of this dish (only when quantity was passed)'),
});

export const QuantityEstimateOutputSchema = z.object({
  quantity: z.number(),
  min_total: z.number(),
  max_total: z.number(),
  exceeds_high_value_threshold: z.boolean().describe('Even the cheapest option is above ₹2,000'),
  any_option_exceeds_high_value_threshold: z.boolean().describe('At least one option is above ₹2,000'),
  exceeds_budget: z.boolean(),
  high_value_threshold: z.number(),
  budget: z.number(),
  basis: z.enum(['matching_dishes', 'alternative_suggestions', 'cheapest_safe_dish']),
  message: z.string().describe('Ready-to-say sentence; relay it to the user before adding to cart'),
});

export const SearchRestaurantsOutputSchema = z.object({
  city: z.string(),
  user_diet: z.string(),
  user_allergens: z.array(z.string()),
  total_matches: z.number(),
  restaurants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      price_band: z.number(),
      open_hours: z.string(),
      is_open: z.boolean(),
      eta_mins: z.number(),
      min_eta_mins: z.number(),
      max_eta_mins: z.number(),
      description: z.string(),
      safe_dish_count: z.number(),
      matching_dishes: z.array(DishSummaryOutputSchema),
    }),
  ),
  alternative_suggestions: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        cuisine: z.string(),
        eta_mins: z.number(),
        match_type: z.literal('partial'),
        matching_dishes: z.array(DishSummaryOutputSchema),
      }),
    )
    .optional(),
  quantity_estimate: QuantityEstimateOutputSchema.nullable().optional(),
});

export const GetMenuOutputSchema = z.object({
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    is_open: z.boolean(),
    open_hours: z.string(),
    eta_mins: z.number(),
    min_eta_mins: z.number(),
    max_eta_mins: z.number(),
    description: z.string(),
  }),
  user_constraints: z.object({
    city: z.string(),
    diet: z.string(),
    allergens: z.array(z.string()),
    budget: z.number(),
  }),
  safe_dishes: z.array(
    DishSummaryOutputSchema.extend({
      is_available: z.boolean(),
      is_safe: z.boolean(),
    }),
  ),
  incompatible_dishes: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        price: z.number(),
        diet_type: z.string(),
        allergens: z.array(z.string()),
        is_safe: z.boolean(),
        blocked_reasons: z.array(z.string()),
      }),
    )
    .optional(),
  notice: z.string().nullable().optional(),
});

export const CartSummaryOutputSchema = z.object({
  empty: z.boolean(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
    })
    .nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
      diet_type: z.string(),
      is_jain: z.boolean(),
      allergens: z.array(z.string()),
      prep_time_mins: z.number(),
    }),
  ),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total_amount: z.number(),
  eta_mins: z.number().nullable(),
  requires_high_value_ack: z.boolean(),
  budget: z.number(),
  exceeds_budget: z.boolean(),
  safety_warnings: z.array(z.string()),
});

export const PreviewOrderOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
  }),
  items: z.array(
    z.object({
      dishId: z.string(),
      dishName: z.string(),
      quantity: z.number(),
      unitPrice: z.number(),
      lineTotal: z.number(),
    }),
  ),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total_amount: z.number(),
  eta_mins: z.number(),
  delivery_instructions: z.string().nullable(),
  requires_high_value_ack: z.boolean(),
  high_value_warning: z.boolean(),
  high_value_message: z.string().nullable(),
  exceeds_budget: z.boolean(),
  budget_warning: z.boolean(),
  budget_warning_message: z.string().nullable(),
  requires_budget_ack: z.boolean(),
  user_budget: z.number(),
});

export const OrderOutputSchema = z.object({
  orderId: z.string(),
  order_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  etaMins: z.number(),
  eta_mins: z.number(),
  remainingEtaMins: z.number(),
  remaining_eta_mins: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  totalAmount: z.number(),
  total_amount: z.number(),
  delivery_instructions: z.string().nullable(),
  cancellation_reason: z.string().nullable(),
  restaurant: z.object({
    id: z.string(),
    name: z.string().optional(),
    city: z.string().optional(),
    cuisine: z.string().optional(),
  }),
  items: z.array(z.record(z.unknown())),
  timeline: z.object({
    placedAt: z.string(),
    acceptedAt: z.string().nullable(),
    preparingAt: z.string().nullable(),
    outForDeliveryAt: z.string().nullable(),
    deliveredAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
  }),
});

export const TimeSlotSchema = z.enum(TIME_SLOTS);
export const WeatherConditionSchema = z.enum(WEATHER_CONDITIONS);

export const GetContextualSuggestionsInputSchema = z.object({
  weather_override: WeatherConditionSchema.optional().describe(
    'Optional simulated weather condition (rainy, hot, cold, pleasant)',
  ),
  time_slot_override: TimeSlotSchema.optional().describe(
    'Optional simulated time slot (breakfast, lunch, evening_snack, dinner, late_night)',
  ),
  limit: z.number().int().min(1).max(12).optional().default(6),
});

export const ContextualSuggestionsOutputSchema = z.object({
  context: z.object({
    city: z.string(),
    local_time_ist: z.string(),
    time_slot: TimeSlotSchema,
    time_label: z.string(),
    weather_condition: WeatherConditionSchema,
    temp_c: z.number(),
    weather_description: z.string(),
    is_live_weather: z.boolean(),
    is_override: z.boolean(),
  }),
  headline: z.string(),
  headline_hinglish: z.string(),
  suggestions: z.array(
    DishSummaryOutputSchema.extend({
      restaurant_id: z.string(),
      restaurant_name: z.string(),
      restaurant_cuisine: z.string(),
      restaurant_rating: z.number(),
      reason: z.string(),
      reason_hinglish: z.string(),
    }),
  ),
});

export const CreateGroupOrderInputSchema = z.object({
  title: z.string().min(1).max(80).optional(),
  restaurant_id: z.string().min(1).optional(),
});

export const GetGroupOrderInputSchema = z.object({
  share_code: z.string().min(4).max(32),
});

export const JoinGroupOrderInputSchema = z.object({
  display_name: z.string().trim().min(1).max(50),
});

export const UpsertGroupItemInputSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  mode: z.enum(['add', 'set']).optional().default('add'),
  replace_restaurant: z.boolean().optional().default(false),
  note: z.string().max(160).optional(),
});

export const UpdateGroupItemInputSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const PreviewGroupOrderInputSchema = z.object({
  share_code: z.string().min(4).max(32),
  delivery_instructions: z.string().max(300).optional(),
});

export const PlaceGroupOrderInputSchema = z.object({
  share_code: z.string().min(4).max(32),
  confirmation_id: z.string().uuid(),
  high_value_confirmed: z.boolean().optional(),
});

export const GroupOrderSummaryOutputSchema = z.object({
  id: z.string(),
  share_code: z.string(),
  share_path: z.string().optional(),
  title: z.string(),
  city: z.string(),
  status: z.enum(['OPEN', 'LOCKED', 'PLACED', 'CANCELLED', 'EXPIRED']),
  expires_at: z.string(),
  host_name: z.string(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
    })
    .nullable(),
  participants: z.array(
    z.object({
      id: z.string(),
      display_name: z.string(),
      is_host: z.boolean(),
      is_ready: z.boolean(),
      item_count: z.number(),
      subtotal: z.number(),
      share_delivery_fee: z.number(),
      share_taxes: z.number(),
      share_total: z.number(),
    }),
  ),
  items: z.array(
    z.object({
      id: z.string(),
      participant_id: z.string(),
      participant_name: z.string(),
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
      diet_type: z.string(),
      is_jain: z.boolean(),
      allergens: z.array(z.string()),
      note: z.string().nullable(),
    }),
  ),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total_amount: z.number(),
  eta_mins: z.number().nullable(),
  requires_high_value_ack: z.boolean(),
  host_safety_warnings: z.array(z.string()),
  linked_order: OrderOutputSchema.nullable(),
});
