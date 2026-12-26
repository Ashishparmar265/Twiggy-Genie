import { PRICING_CONSTANTS, type OrderStatus } from './constants';

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Spec M2 Formula:
 * ETA_total = max(dish.prep_time_mins) + ceil(Distance_Haversine(user, restaurant) * 3.5 mins/km) + 5 mins buffer
 */
export function calculateEtaMins(
  maxPrepTimeMins: number,
  userLat: number,
  userLng: number,
  restaurantLat: number,
  restaurantLng: number,
): number {
  const distanceKm = haversineKm(userLat, userLng, restaurantLat, restaurantLng);
  const travelMins = Math.ceil(distanceKm * 3.5);
  return Math.max(0, maxPrepTimeMins) + travelMins + 5;
}

export interface PricedCartItem {
  unitPrice: number;
  quantity: number;
}

export interface PricingBreakdown {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  requiresHighValueAck: boolean;
}

export function calculatePricing(
  items: readonly PricedCartItem[],
): PricingBreakdown {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0,
  );
  const deliveryFee = subtotal > 0 ? PRICING_CONSTANTS.FLAT_DELIVERY_FEE : 0;
  const taxes = Math.round(subtotal * PRICING_CONSTANTS.TAX_RATE);
  const totalAmount = subtotal + deliveryFee + taxes;
  const requiresHighValueAck =
    totalAmount > PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD;

  return {
    subtotal,
    deliveryFee,
    taxes,
    totalAmount,
    requiresHighValueAck,
  };
}

export type QuantityEstimateBasis =
  | 'matching_dishes'
  | 'alternative_suggestions'
  | 'cheapest_safe_dish';

export interface QuantityEstimate {
  quantity: number;
  min_total: number;
  max_total: number;
  /** Even the cheapest option is above ₹2,000. */
  exceeds_high_value_threshold: boolean;
  /** At least one option (the priciest) is above ₹2,000. */
  any_option_exceeds_high_value_threshold: boolean;
  exceeds_budget: boolean;
  high_value_threshold: number;
  budget: number;
  basis: QuantityEstimateBasis;
  message: string;
}

function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

/**
 * Deterministic order-total estimate for "10 biryanis"-style requests, so the agent can
 * warn about the ₹2,000 gate and the profile budget before anything is in the cart instead
 * of doing the arithmetic itself. Totals use the same pricing as preview_order.
 * Returns null when there are no candidate prices.
 */
export function estimateQuantityTotal(
  quantity: number,
  unitPrices: readonly number[],
  budget: number,
  basis: QuantityEstimateBasis,
): QuantityEstimate | null {
  const prices = unitPrices.filter((p) => Number.isFinite(p) && p > 0);
  if (prices.length === 0 || !Number.isInteger(quantity) || quantity < 1) {
    return null;
  }
  const totalFor = (unitPrice: number) =>
    calculatePricing([{ unitPrice, quantity }]).totalAmount;
  const minTotal = totalFor(Math.min(...prices));
  const maxTotal = totalFor(Math.max(...prices));
  const threshold = PRICING_CONSTANTS.HIGH_VALUE_THRESHOLD;
  const exceedsHighValue = minTotal > threshold;
  const exceedsBudget = minTotal > budget;

  const portions = `${quantity} portion${quantity === 1 ? '' : 's'}`;
  const range =
    minTotal === maxTotal
      ? `about ${formatRupees(minTotal)}`
      : `about ${formatRupees(minTotal)}–${formatRupees(maxTotal)}`;
  const limits: string[] = [];
  if (exceedsHighValue) limits.push(`above ${formatRupees(threshold)}`);
  if (exceedsBudget) limits.push(`above your ${formatRupees(budget)} budget`);
  // Cheapest option fits but pricier ones do not: still worth saying up front.
  const pricierLimits: string[] = [];
  if (!exceedsHighValue && maxTotal > threshold) pricierLimits.push(`above ${formatRupees(threshold)}`);
  if (!exceedsBudget && maxTotal > budget) pricierLimits.push(`above your ${formatRupees(budget)} budget`);

  let message = `${portions} would cost ${range}`;
  if (limits.length > 0) message += `, which is ${limits.join(' and ')}`;
  if (pricierLimits.length > 0) {
    message += `${limits.length > 0 ? ', and' : ';'} the pricier options are ${pricierLimits.join(' and ')}`;
  }
  message +=
    limits.length > 0 || pricierLimits.length > 0
      ? ", so I'll ask you to confirm again before placing the order."
      : `, within ${formatRupees(threshold)} and your ${formatRupees(budget)} budget.`;

  return {
    quantity,
    min_total: minTotal,
    max_total: maxTotal,
    exceeds_high_value_threshold: exceedsHighValue,
    any_option_exceeds_high_value_threshold: maxTotal > threshold,
    exceeds_budget: exceedsBudget,
    high_value_threshold: threshold,
    budget,
    basis,
    message,
  };
}

/**
 * State-aware remaining ETA that stays consistent with the 65-second order simulator.
 */
export function calculateRemainingEtaMins(
  status: OrderStatus,
  totalEtaMins: number,
): number {
  switch (status) {
    case 'PLACED':
      return totalEtaMins;
    case 'ACCEPTED':
      return Math.max(1, Math.round(totalEtaMins * 0.85));
    case 'PREPARING':
      return Math.max(1, Math.round(totalEtaMins * 0.6));
    case 'OUT_FOR_DELIVERY':
      return Math.max(1, Math.round(totalEtaMins * 0.3));
    case 'DELIVERED':
    case 'CANCELLED':
      return 0;
  }
}
