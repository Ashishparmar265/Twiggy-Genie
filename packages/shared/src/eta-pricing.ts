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
