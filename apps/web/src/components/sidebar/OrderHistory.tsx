'use client';

import React from 'react';
import {
  Clock,
  Heart,
  RotateCcw,
  Sparkles,
  Utensils,
} from 'lucide-react';
import type { OrderHistorySummary, OrderSummary } from '@/types/twiggy';

interface OrderHistoryProps {
  orders: OrderSummary[];
  history: OrderHistorySummary | null;
  currentCity: string;
  selectedOrderId?: string | null;
  onSelectOrder: (orderId: string) => void;
  onReorder: (prompt: string) => void;
}

const ACTIVE_STATUSES = new Set([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
]);

function shortStatusLabel(status: OrderSummary['status']): string {
  switch (status) {
    case 'PLACED':
      return 'Placed';
    case 'ACCEPTED':
      return 'Accepted';
    case 'PREPARING':
      return 'Prep';
    case 'OUT_FOR_DELIVERY':
      return 'On Way';
    case 'DELIVERED':
      return 'Delivered';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

export function OrderHistory({
  orders,
  history,
  currentCity,
  selectedOrderId,
  onSelectOrder,
  onReorder,
}: OrderHistoryProps) {
  const activeOrders = orders.filter((o) => ACTIVE_STATUSES.has(o.status));
  const pastOrders = orders.filter((o) => o.status === 'DELIVERED');

  const topDish = history?.top_dishes?.[0];
  const topRestaurant = history?.top_restaurants?.[0];

  return (
    <div className="space-y-5">
      {/* Active Orders */}
      <div>
        <div className="flex items-center justify-between px-1 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Active Orders
          </span>
          {activeOrders.length > 0 && (
            <span className="rounded-full bg-[#FFF7ED] border border-[#FED7AA] px-1.5 py-0.5 text-[10px] font-semibold text-[#C2410C]">
              {activeOrders.length} live
            </span>
          )}
        </div>

        {activeOrders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-[11px] text-slate-400">
            No orders currently in flight.
          </div>
        ) : (
          <div className="space-y-1.5">
            {activeOrders.map((order) => {
              const isSelected = selectedOrderId === order.orderId;
              return (
                <button
                  key={order.orderId}
                  type="button"
                  onClick={() => onSelectOrder(order.orderId)}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 transition-all ${
                    isSelected
                      ? 'border-[#FC8019] bg-[#FFF7ED] shadow-xs'
                      : 'border-slate-200 bg-white hover:border-[#FDBA74] hover:bg-orange-50/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-800">
                      <span className="w-2 h-2 rounded-full bg-[#FF5200] animate-pulse" />
                      #{order.orderId.slice(0, 8)}
                    </span>
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                      {shortStatusLabel(order.status)}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-800 truncate mt-1">
                    {order.restaurant?.name ?? order.restaurant?.id}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#FC8019]" />
                      {order.remainingEtaMins}m ETA
                    </span>
                    <span className="font-semibold text-slate-700">
                      ₹{order.totalAmount}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Past orders (used for preference memory) */}
      <div>
        <div className="flex items-center justify-between px-1 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Past Orders
          </span>
          {history && history.total_orders > 0 && (
            <span
              title="Genie uses these to remember what you like"
              className="inline-flex items-center gap-1 text-[10px] font-medium text-[#C2410C]"
            >
              <Sparkles className="w-2.5 h-2.5" />
              Memory
            </span>
          )}
        </div>

        {pastOrders.length === 0 && !topDish ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-[11px] text-slate-400">
            Completed orders will appear here for 1-click reorder.
          </div>
        ) : (
          <div className="space-y-2">
            {pastOrders.slice(0, 4).map((order) => {
              const itemSummary = order.items
                .map((i) => `${i.quantity}x ${i.dishName}`)
                .join(', ');
              const reorderPrompt = `Reorder ${itemSummary} from ${order.restaurant?.name ?? order.restaurant?.id}`;
              const isOtherCity = Boolean(
                order.restaurant?.city &&
                  order.restaurant.city.toLowerCase() !==
                    currentCity.toLowerCase(),
              );
              return (
                <div
                  key={order.orderId}
                  className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 hover:border-slate-300 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 truncate">
                        {order.restaurant?.name ?? order.restaurant?.id}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {itemSummary}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-700 shrink-0">
                      ₹{order.totalAmount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-400">
                      #{order.orderId.slice(0, 8)}
                    </span>
                    {isOtherCity ? (
                      <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                        {order.restaurant?.city}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onReorder(reorderPrompt)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FFEDD5] px-2 py-1 text-[11px] font-semibold text-[#C2410C] transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reorder
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {topDish && (
              <div className="rounded-xl border border-amber-200/80 bg-gradient-to-br from-[#FFF7ED] to-white p-2.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#C2410C]">
                  <Heart className="w-3 h-3 fill-[#FC8019] text-[#FC8019]" />
                  Usual Favorite
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 truncate flex items-center gap-1">
                      <Utensils className="w-3 h-3 text-slate-400 shrink-0" />
                      {topDish.dishName}
                    </div>
                    {topRestaurant && (
                      <div className="text-[11px] text-slate-500 truncate">
                        {topRestaurant.name} • {topDish.count}x ordered
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onReorder(
                        topRestaurant
                          ? `Order my usual ${topDish.dishName} from ${topRestaurant.name}`
                          : `Order my usual ${topDish.dishName}`,
                      )
                    }
                    className="shrink-0 rounded-lg bg-[#FC8019] hover:bg-[#FF5200] px-2 py-1 text-[11px] font-semibold text-white transition-colors"
                  >
                    Order
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

