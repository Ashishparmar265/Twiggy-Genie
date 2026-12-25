import { getToolOrDynamicToolName, isToolUIPart, type UIMessage } from 'ai';
import type {
  CartSummary,
  DishCardItem,
  GenieMessageMetadata,
  OrderPreviewPayload,
  OrderSummary,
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

const CART_MUTATION_TOOLS = new Set([
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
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
  if (output && typeof output === 'object') {
    const asObj = output as {
      isError?: boolean;
      structuredContent?: unknown;
    };
    if (asObj.structuredContent !== undefined && !asObj.isError) {
      return asObj.structuredContent;
    }
  }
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
          restaurant_city: r.city,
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
      city?: string;
      cuisine: string;
      rating: number;
      is_open: boolean;
      eta_mins: number;
    };
    const safeDishes = (data.safe_dishes as DishCardItem[]).map((d) => ({
      ...d,
      restaurant_id: r.id,
      restaurant_name: r.name,
      restaurant_city: r.city,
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
          restaurant_city: r.city,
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

  if (
    toolName === 'get_contextual_suggestions' &&
    Array.isArray(data.suggestions)
  ) {
    const context = data.context as { city?: string } | undefined;
    const dishes = (data.suggestions as DishCardItem[]).map((d) => ({
      ...d,
      restaurant_city: d.restaurant_city ?? context?.city,
      restaurant_is_open: true,
      is_safe: true,
    }));
    return { dishes, restaurants: [] };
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
  const order = extractPlacedOrderFromOutput(output);
  return order?.orderId ?? null;
}

export function extractPlacedOrderFromOutput(
  output: unknown,
): OrderSummary | null {
  const parsed = parseMcpOutputJson(output);
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as {
    error?: boolean;
    orderId?: string;
    order_id?: string;
    status?: OrderSummary['status'];
    order?: Partial<OrderSummary> & {
      order_id?: string;
      eta_mins?: number;
      remaining_eta_mins?: number;
      total_amount?: number;
    };
    eta_mins?: number;
    remaining_eta_mins?: number;
    total_amount?: number;
  };
  if (obj.error) return null;

  const candidate =
    obj.order && typeof obj.order === 'object'
      ? obj.order
      : (obj as Partial<OrderSummary> & {
          order_id?: string;
          eta_mins?: number;
          remaining_eta_mins?: number;
          total_amount?: number;
        });
  const orderId = candidate.orderId ?? candidate.order_id;
  if (!orderId || !candidate.status) return null;

  const etaMins = candidate.etaMins ?? candidate.eta_mins ?? 0;
  return {
    ...(candidate as OrderSummary),
    orderId,
    etaMins,
    remainingEtaMins:
      candidate.remainingEtaMins ?? candidate.remaining_eta_mins ?? etaMins,
    totalAmount: candidate.totalAmount ?? candidate.total_amount ?? 0,
  };
}

/**
 * Removes incomplete tool-call parts (e.g., from Stop button or interrupted stream)
 * so LLM providers never receive an unmatched functionCall without a tool result.
 */
export function sanitizeMessagesForReplay<
  T extends UIMessage<unknown> = UIMessage<GenieMessageMetadata>,
>(messages: T[]): T[] {
  const out: T[] = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.parts)) continue;
    const filteredParts = msg.parts.filter((part) => {
      if (!isToolUIPart(part)) return true;
      return part.state === 'output-available' || part.state === 'output-error';
    });

    if (msg.role === 'assistant' && filteredParts.length === 0) {
      out.push({
        ...msg,
        parts: [{ type: 'text', text: '[Stopped before completion]' }],
      });
      continue;
    }

    if (filteredParts.length > 0) {
      out.push({ ...msg, parts: filteredParts });
    }
  }
  return out;
}

/**
 * Returns the latest active confirmation_id from preview_order, clearing it
 * if a subsequent cart mutation or place_order succeeded.
 */
export function findLatestValidPreviewId(
  messages: UIMessage<GenieMessageMetadata>[],
): string | null {
  let latestId: string | null = null;
  for (const msg of messages) {
    if (msg.role !== 'assistant' || !Array.isArray(msg.parts)) continue;
    for (const part of msg.parts) {
      if (!isToolUIPart(part)) continue;
      const toolName = getToolOrDynamicToolName(part);
      if (part.state !== 'output-available') continue;

      if (CART_MUTATION_TOOLS.has(toolName)) {
        const parsed = parseMcpOutputJson(part.output) as { error?: boolean } | null;
        if (!parsed?.error) {
          latestId = null;
        }
      } else if (
        toolName === 'preview_order' ||
        toolName === 'preview_group_order'
      ) {
        const preview = extractOrderPreviewFromOutput(part.output);
        if (preview) latestId = preview.confirmation_id;
      } else if (
        toolName === 'place_order' ||
        toolName === 'place_group_order'
      ) {
        const placed = extractPlacedOrderId(part.output);
        if (placed) latestId = null;
      }
    }
  }
  return latestId;
}

export function isPreviewOutOfSyncWithCart(
  preview: OrderPreviewPayload,
  cart: CartSummary | null,
): boolean {
  if (!cart) return false;
  if (cart.empty) return true;
  if (cart.restaurant?.id && cart.restaurant.id !== preview.restaurant.id) {
    return true;
  }
  if (cart.total_amount !== preview.total_amount) return true;
  if (cart.items.length !== preview.items.length) return true;

  const cartMap = new Map(
    cart.items.map((i) => [i.dish_id, `${i.quantity}:${i.unit_price}`]),
  );
  for (const item of preview.items) {
    if (cartMap.get(item.dishId) !== `${item.quantity}:${item.unitPrice}`) {
      return true;
    }
  }
  return false;
}

export function looksLikeSafetyRefusalText(
  text: string,
  hasToolBlocks: boolean,
  hasSafeResultCards: boolean,
): boolean {
  if (hasToolBlocks || hasSafeResultCards || !text.trim()) return false;
  if (
    /\b(no dishes were blocked|not blocked|0 blocked|completely safe)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  return (
    /\b(cannot|can't|unable to|won't|refuse[sd]?|blocked|violat(?:es?|ing)|conflict(?:s|ing)?)\b[^.!?\n]{0,120}\b(allerg(?:en|ic|y)|diet(?:ary)?|jain|peanut|shellfish|dairy|gluten|soy|egg|non-?veg|guardrail)\b/i.test(
      text,
    ) ||
    /\b(allerg(?:en|ic|y)|dietary guardrail|diet violation)\b[^.!?\n]{0,80}\b(cannot|can't|unable|blocked|prevented|refused)\b/i.test(
      text,
    )
  );
}

export function formatApiErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object') return fallback;
  const obj = data as {
    message?: unknown;
    details?: {
      formErrors?: unknown;
      fieldErrors?: Record<string, unknown>;
    };
  };
  if (typeof obj.message === 'string' && obj.message.trim()) {
    return obj.message;
  }
  const parts: string[] = [];
  if (Array.isArray(obj.details?.formErrors)) {
    for (const err of obj.details.formErrors) {
      if (typeof err === 'string' && err) parts.push(err);
    }
  }
  if (obj.details?.fieldErrors && typeof obj.details.fieldErrors === 'object') {
    for (const [field, errs] of Object.entries(obj.details.fieldErrors)) {
      if (Array.isArray(errs) && errs.length > 0 && typeof errs[0] === 'string') {
        parts.push(`${field}: ${errs[0]}`);
      }
    }
  }
  return parts.length > 0 ? parts.join(' • ') : fallback;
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
