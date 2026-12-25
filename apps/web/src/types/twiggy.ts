import type { OrderStatus, UserDiet } from '@twiggy/shared';

export interface UserProfile {
  id: string;
  email: string;
  name?: string | null;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: UserDiet;
  allergens: string[];
  budget: number;
  is_eval?: boolean;
}

export interface CartItemView {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  diet_type: string;
  is_jain: boolean;
  allergens: string[];
  prep_time_mins: number;
}

export interface CartSummary {
  empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  } | null;
  items: CartItemView[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_mins: number | null;
  requires_high_value_ack: boolean;
  budget: number;
  exceeds_budget: boolean;
  safety_warnings: string[];
}

export interface OrderSummary {
  orderId: string;
  order_id: string;
  status: OrderStatus;
  etaMins: number;
  remainingEtaMins: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  totalAmount: number;
  delivery_instructions?: string | null;
  cancellation_reason?: string | null;
  restaurant: {
    id: string;
    name?: string;
    city?: string;
    cuisine?: string;
  };
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal?: number;
  }>;
  timeline: {
    placedAt: string;
    acceptedAt: string | null;
    preparingAt: string | null;
    outForDeliveryAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
  };
}

export interface OrderHistorySummary {
  total_orders: number;
  top_restaurants: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    count: number;
  }>;
  top_dishes: Array<{
    dishId: string;
    dishName: string;
    restaurantId: string;
    count: number;
  }>;
}

export interface ToolTraceMeta {
  durationMs: number;
  status: 'success' | 'guardrail_blocked' | 'error';
  code?: string;
}

export interface GenieMessageMetadata {
  toolTraces?: Record<string, ToolTraceMeta>;
  provider?: string;
  modelId?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}
