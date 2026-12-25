'use client';

import React from 'react';
import {
  AlertTriangle,
  Clock,
  Radio,
  Receipt,
  ShoppingBag,
  Store,
} from 'lucide-react';
import type { CartSummary, OrderSummary } from '@/types/twiggy';
import { OrderStepperCard } from './OrderStepperCard';

interface RightPanelProps {
  cart: CartSummary | null;
  orders: OrderSummary[];
  sseConnected: boolean;
  onCancelOrder: (orderId: string) => Promise<void>;
}

export function RightPanel({
  cart,
  orders,
  sseConnected,
  onCancelOrder,
}: RightPanelProps) {
  return (
    <aside className="flex flex-col h-full bg-slate-950/70 border-l border-slate-800/90 overflow-y-auto">
      <div className="px-4 py-3 border-b border-slate-800/90 flex items-center justify-between sticky top-0 bg-slate-950/95 backdrop-blur z-10">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-indigo-400" />
          <span className="font-semibold text-sm text-white">
            Live Cart & Orders
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full border ${
            sseConnected
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
        >
          <Radio className="w-3 h-3" />
          {sseConnected ? 'SSE Live' : 'Reconnecting'}
        </span>
      </div>

      <div className="p-4 space-y-6">
        {/* Live Cart Section */}
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Active Cart
          </div>

          {!cart || cart.empty ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-500">
              Your cart is empty. Ask Genie to search restaurants or add a dish!
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
              {cart.restaurant && (
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <Store className="w-4 h-4 text-indigo-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {cart.restaurant.name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {cart.restaurant.cuisine} • {cart.restaurant.city}
                      </div>
                    </div>
                  </div>
                  {cart.eta_mins !== null && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 rounded-full shrink-0">
                      <Clock className="w-3 h-3" />
                      {cart.eta_mins}m
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-2 text-xs">
                {cart.items.map((item) => (
                  <div
                    key={item.dish_id}
                    className="flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-slate-100 font-medium truncate">
                        {item.quantity}x {item.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.diet_type}
                        {item.is_jain ? ' • jain' : ''} • ₹{item.unit_price} each
                      </div>
                    </div>
                    <div className="text-slate-200 font-medium shrink-0">
                      ₹{item.line_total}
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-800 pt-2.5 space-y-1 text-xs text-slate-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>₹{cart.subtotal}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery Fee</span>
                  <span>₹{cart.delivery_fee}</span>
                </div>
                <div className="flex justify-between">
                  <span>Taxes (5% GST)</span>
                  <span>₹{cart.taxes}</span>
                </div>
                <div className="flex justify-between text-sm font-semibold text-white pt-1 border-t border-slate-800/80">
                  <span>Total</span>
                  <span>₹{cart.total_amount}</span>
                </div>
              </div>

              {cart.requires_high_value_ack && (
                <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 p-2.5 text-[11px] text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                  <span>
                    High-value order (&gt; ₹2,000): explicit second confirmation will be required before placing.
                  </span>
                </div>
              )}

              {cart.exceeds_budget && !cart.requires_high_value_ack && (
                <div className="flex items-start gap-2 rounded-lg bg-sky-500/10 border border-sky-500/30 p-2.5 text-[11px] text-sky-200">
                  <Receipt className="w-4 h-4 shrink-0 text-sky-400" />
                  <span>
                    Exceeds your soft meal budget of ₹{cart.budget}.
                  </span>
                </div>
              )}

              {cart.safety_warnings.length > 0 && (
                <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 p-2.5 text-[11px] text-rose-200 space-y-1">
                  {cart.safety_warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Live Orders Section */}
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Order Tracking ({orders.length})
          </div>

          {orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-500">
              No orders placed yet. Once confirmed, live transitions (10s → 15s → 20s → 20s) appear here automatically.
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <OrderStepperCard
                  key={order.orderId}
                  order={order}
                  onCancel={onCancelOrder}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
