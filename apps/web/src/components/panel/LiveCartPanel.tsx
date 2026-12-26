'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Minus,
  Plus,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
} from 'lucide-react';
import type { CartSummary } from '@/types/twiggy';
import { FssaiBadge } from '../chat/FssaiBadge';

interface LiveCartPanelProps {
  cart: CartSummary | null;
  isBusy: boolean;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewCheckout: () => void;
}

export function LiveCartPanel({
  cart,
  isBusy,
  onUpdateQuantity,
  onClearCart,
  onPreviewCheckout,
}: LiveCartPanelProps) {
  const [mutatingDishId, setMutatingDishId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);

  async function handleQty(dishId: string, nextQty: number) {
    setMutatingDishId(dishId);
    setCartError(null);
    try {
      await onUpdateQuantity(dishId, nextQty);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to update cart');
    } finally {
      setMutatingDishId(null);
    }
  }

  async function handleClear() {
    setClearing(true);
    setCartError(null);
    try {
      await onClearCart();
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to clear cart');
    } finally {
      setClearing(false);
    }
  }

  if (!cart || cart.empty) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center space-y-2">
        <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-slate-400">
          <ShoppingBag className="w-4 h-4" />
        </div>
        <div className="text-xs font-semibold text-slate-600">
          Your cart is empty
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Ask Genie for dishes or click <span className="font-semibold">+ Add</span> on any dish card to populate your live cart.
        </p>
      </div>
    );
  }

  const safetyPassed = cart.safety_warnings.length === 0;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
      {/* Restaurant Banner */}
      {cart.restaurant && (
        <div className="px-4 py-3 border-b border-slate-100 bg-[#FFF7ED]/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#FC8019]/15 border border-[#FED7AA] flex items-center justify-center shrink-0">
              <Store className="w-3.5 h-3.5 text-[#FF5200]" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-slate-900 truncate">
                {cart.restaurant.name}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {cart.restaurant.cuisine} • {cart.restaurant.city}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {cart.eta_mins !== null && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#C2410C] bg-white border border-[#FED7AA] px-2 py-0.5 rounded-full">
                <Clock className="w-3 h-3 text-[#FC8019]" />
                {cart.eta_mins}m
              </span>
            )}
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClear()}
              title="Clear cart"
              aria-label="Clear cart"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="p-4 space-y-3.5">
        {/* Items */}
        <div className="space-y-2.5">
          {cart.items.map((item) => {
            const busyItem = mutatingDishId === item.dish_id;
            return (
              <div
                key={item.dish_id}
                className="flex items-start justify-between gap-2 text-xs"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <div className="mt-0.5">
                    <FssaiBadge
                      dietType={item.diet_type}
                      isJain={item.is_jain}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ₹{item.unit_price} each
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50">
                    <button
                      type="button"
                      disabled={busyItem}
                      onClick={() =>
                        void handleQty(item.dish_id, item.quantity - 1)
                      }
                      aria-label={`Decrease ${item.name} quantity`}
                      className="p-1 text-slate-600 hover:text-[#FF5200] disabled:opacity-40"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-1.5 text-[11px] font-bold text-slate-900 min-w-[18px] text-center">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busyItem}
                      onClick={() =>
                        void handleQty(item.dish_id, item.quantity + 1)
                      }
                      aria-label={`Increase ${item.name} quantity`}
                      className="p-1 text-slate-600 hover:text-[#16A34A] disabled:opacity-40"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <span className="font-bold text-slate-900 w-11 text-right">
                    ₹{item.line_total}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bill Summary */}
        <div className="border-t border-slate-100 pt-3 space-y-1 text-xs text-slate-500">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="text-slate-700 font-medium">₹{cart.subtotal}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery Fee</span>
            <span className="text-slate-700 font-medium">
              {cart.delivery_fee > 0 ? `₹${cart.delivery_fee}` : 'Free'}
            </span>
          </div>
          <div className="flex justify-between">
            <span>GST</span>
            <span className="text-slate-700 font-medium">
              {cart.taxes > 0 ? `₹${cart.taxes}` : 'Included'}
            </span>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-2 border-t border-slate-200">
            <span>Total</span>
            <span>₹{cart.total_amount}</span>
          </div>
        </div>

        {/* Safety Check Pill */}
        <div
          className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-[11px] ${
            safetyPassed
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <ShieldCheck
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              safetyPassed ? 'text-[#16A34A]' : 'text-[#DC2626]'
            }`}
          />
          <div>
            <div className="font-bold">
              {safetyPassed ? 'Safety Check: Passed' : 'Safety Check: Warning'}
            </div>
            {!safetyPassed && (
              <div className="mt-0.5 space-y-0.5">
                {cart.safety_warnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* High-value / Budget Warnings */}
        {cart.requires_high_value_ack && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              High-value order (&gt; ₹2,000): explicit double confirmation will be required at checkout.
            </span>
          </div>
        )}

        {cart.exceeds_budget && !cart.requires_high_value_ack && (
          <div className="flex items-start gap-2 rounded-xl bg-sky-50 border border-sky-200 p-2.5 text-[11px] text-sky-900">
            <Receipt className="w-4 h-4 shrink-0 text-sky-600" />
            <span>Exceeds your soft meal budget of ₹{cart.budget}.</span>
          </div>
        )}

        {cartError && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
            {cartError}
          </div>
        )}

        {/* Quick Checkout CTA via Genie */}
        <button
          type="button"
          disabled={isBusy || !safetyPassed}
          onClick={onPreviewCheckout}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 disabled:opacity-50 py-2.5 px-3 text-xs font-bold text-white shadow-xs transition-all"
        >
          <span>Preview Order with Genie</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

