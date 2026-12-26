import type {
  OrderStatus,
  TimeSlot,
  UserDiet,
  WeatherCondition,
} from '@twiggy/shared';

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

export interface DishCardItem {
  id: string;
  name: string;
  price: number;
  diet_type: 'veg' | 'egg' | 'nonveg' | string;
  is_jain: boolean;
  spice_level: number;
  allergens: string[];
  prep_time_mins: number;
  eta_mins?: number;
  rating: number;
  is_available?: boolean;
  is_safe?: boolean;
  blocked_reasons?: string[];
  restaurant_id?: string;
  restaurant_name?: string;
  restaurant_city?: string;
  restaurant_rating?: number;
  restaurant_cuisine?: string;
  restaurant_is_open?: boolean;
}

export interface RestaurantSearchCardItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  open_hours: string;
  is_open: boolean;
  eta_mins: number;
  min_eta_mins: number;
  description: string;
  safe_dish_count: number;
  matching_dishes: DishCardItem[];
}

export interface OrderPreviewPayload {
  share_code?: string;
  confirmation_id: string;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
  };
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_mins: number;
  delivery_instructions?: string | null;
  requires_high_value_ack: boolean;
  high_value_warning: boolean;
  high_value_message?: string | null;
  exceeds_budget: boolean;
  budget_warning: boolean;
  budget_warning_message?: string | null;
  requires_budget_ack?: boolean;
  user_budget: number;
}

export interface ContextualSuggestionItem extends DishCardItem {
  restaurant_id: string;
  restaurant_name: string;
  restaurant_cuisine: string;
  restaurant_rating: number;
  eta_mins: number;
  reason: string;
  reason_hinglish: string;
}

export interface ContextualSuggestionsPayload {
  context: {
    city: string;
    local_time_ist: string;
    time_slot: TimeSlot;
    time_label: string;
    weather_condition: WeatherCondition;
    temp_c: number;
    weather_description: string;
    is_live_weather: boolean;
    is_override: boolean;
  };
  headline: string;
  headline_hinglish: string;
  suggestions: ContextualSuggestionItem[];
}

export interface GroupParticipantView {
  id: string;
  display_name: string;
  is_host: boolean;
  is_ready: boolean;
  item_count: number;
  subtotal: number;
  share_delivery_fee: number;
  share_taxes: number;
  share_total: number;
}

export interface GroupCartItemView {
  id: string;
  participant_id: string;
  participant_name: string;
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  diet_type: string;
  is_jain: boolean;
  allergens: string[];
  note: string | null;
}

export interface GroupOrderSummary {
  id: string;
  share_code: string;
  title: string;
  city: string;
  status: 'OPEN' | 'LOCKED' | 'PLACED' | 'CANCELLED' | 'EXPIRED';
  expires_at: string;
  host_name: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  } | null;
  participants: GroupParticipantView[];
  items: GroupCartItemView[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
  eta_mins: number | null;
  requires_high_value_ack: boolean;
  host_safety_warnings: string[];
  linked_order: OrderSummary | null;
}
