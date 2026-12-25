import type {
  DishCardItem,
  OrderPreviewPayload,
  RestaurantSearchCardItem,
  ToolTraceMeta,
} from '@/types/twiggy';

const SENSITIVE_KEYS = new Set([
  'token',
  'authorization',
  'password',
  'password_hash',
  'api_token',
  'secret',
]);

export function sanitizeToolArgs(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeToolArgs(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase())
        ? '[REDACTED]'
        : sanitizeToolArgs(v);
    }
    return out;
  }
  return value;
}

export function unwrapMcpOutputText(output: unknown): string | null {
  if (!output) return null;
  if (typeof output === 'string') return output;
  const asObj = output as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = asObj?.content?.find((c) => typeof c.text === 'string')?.text;
  if (!text) return null;
  return text
    .replace(/^<untrusted_restaurant_data>\s*/i, '')
    .replace(/\s*<\/untrusted_restaurant_data>$/i, '')
    .trim();
}

export function parseMcpOutputJson(output: unknown): unknown {
  const cleanText = unwrapMcpOutputText(output);
  if (!cleanText) return output;
  try {
    return JSON.parse(cleanText);
  } catch {
    return cleanText;
  }
}

export function classifyToolOutput(
  state: string,
  output: unknown,
  traceMeta?: ToolTraceMeta,
): {
  kind: 'running' | 'success' | 'guardrail_blocked' | 'error';
  code?: string;
  message?: string;
  parsedOutput: unknown;
} {
  if (state === 'input-streaming' || state === 'input-available') {
    return { kind: 'running', parsedOutput: output };
  }

  const parsedOutput = parseMcpOutputJson(output);
  let detectedCode = traceMeta?.code;
  let detectedKind = traceMeta?.status;
  let detectedMessage: string | undefined;

  if (parsedOutput && typeof parsedOutput === 'object') {
    const obj = parsedOutput as {
      error?: boolean;
      code?: string;
      message?: string;
    };
    if (obj.message && typeof obj.message === 'string') {
      detectedMessage = obj.message;
    }
    if (obj.error && obj.code && !detectedKind) {
      detectedCode = obj.code;
      detectedKind =
        obj.code === 'INTERNAL_ERROR' || obj.code === 'INTERNAL_SERVER_ERROR'
          ? 'error'
          : 'guardrail_blocked';
    }
  }

  const asObj = output as { isError?: boolean } | undefined;
  if (!detectedKind && asObj?.isError) {
    detectedKind = 'error';
  }

  if (state === 'output-error') {
    return {
      kind: detectedKind ?? 'error',
      code: detectedCode,
      message: detectedMessage,
      parsedOutput,
    };
  }

  return {
    kind: detectedKind ?? 'success',
    code: detectedCode,
    message: detectedMessage,
    parsedOutput,
  };
}

export function extractDishesFromToolOutput(
  toolName: string,
  output: unknown,
): {
  dishes: DishCardItem[];
  restaurants: RestaurantSearchCardItem[];
} {
  const parsed = parseMcpOutputJson(output);
  if (!parsed || typeof parsed !== 'object') {
    return { dishes: [], restaurants: [] };
  }

  const data = parsed as Record<string, unknown>;
  if (data.error) {
    return { dishes: [], restaurants: [] };
  }

  if (toolName === 'search_restaurants' && Array.isArray(data.restaurants)) {
    const restaurants = data.restaurants as RestaurantSearchCardItem[];
    const dishes: DishCardItem[] = [];
    for (const r of restaurants) {
      if (!Array.isArray(r.matching_dishes)) continue;
      for (const d of r.matching_dishes) {
        dishes.push({
          ...d,
          restaurant_id: r.id,
          restaurant_name: r.name,
          restaurant_rating: r.rating,
          restaurant_cuisine: r.cuisine,
          restaurant_is_open: r.is_open,
          eta_mins: d.eta_mins ?? r.eta_mins,
        });
      }
    }
    return { dishes, restaurants };
  }

  if (toolName === 'get_menu' && data.restaurant && Array.isArray(data.safe_dishes)) {
    const r = data.restaurant as {
      id: string;
      name: string;
      cuisine: string;
      rating: number;
      is_open: boolean;
      eta_mins: number;
    };
    const safeDishes = (data.safe_dishes as DishCardItem[]).map((d) => ({
      ...d,
      restaurant_id: r.id,
      restaurant_name: r.name,
      restaurant_rating: r.rating,
      restaurant_cuisine: r.cuisine,
      restaurant_is_open: r.is_open,
      eta_mins: d.eta_mins ?? r.eta_mins,
    }));
    const blockedDishes = Array.isArray(data.incompatible_dishes)
      ? (data.incompatible_dishes as DishCardItem[]).map((d) => ({
          ...d,
          is_safe: false,
          restaurant_id: r.id,
          restaurant_name: r.name,
          restaurant_rating: r.rating,
          restaurant_cuisine: r.cuisine,
          restaurant_is_open: r.is_open,
          eta_mins: d.eta_mins ?? r.eta_mins,
        }))
      : [];
    return {
      dishes: [...safeDishes, ...blockedDishes],
      restaurants: [],
    };
  }

  return { dishes: [], restaurants: [] };
}

export function extractOrderPreviewFromOutput(
  output: unknown,
): OrderPreviewPayload | null {
  const parsed = parseMcpOutputJson(output);
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Partial<OrderPreviewPayload> & { error?: boolean };
  if (obj.error || !obj.confirmation_id || !Array.isArray(obj.items)) {
    return null;
  }
  return obj as OrderPreviewPayload;
}

export function extractPlacedOrderId(output: unknown): string | null {
  const parsed = parseMcpOutputJson(output);
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as { orderId?: string; order_id?: string };
  return obj.orderId ?? obj.order_id ?? null;
}

export const GUARDRAIL_CODES = new Set([
  'ALLERGEN_VIOLATION',
  'DIET_VIOLATION',
  'RESTAURANT_CLOSED',
  'DISH_UNAVAILABLE',
  'CITY_MISMATCH',
  'CART_RESTAURANT_CONFLICT',
  'HIGH_VALUE_CONFIRMATION_REQUIRED',
  'USER_CONFIRMATION_REQUIRED',
]);

