'use client';

import React, { useEffect, useRef } from 'react';
import { Radio, ShoppingBag, X } from 'lucide-react';
import type { CartSummary, OrderSummary } from '@/types/twiggy';
import { LiveCartPanel } from './panel/LiveCartPanel';
import { LiveOrderTracker } from './panel/LiveOrderTracker';

interface RightPanelProps {
  cart: CartSummary | null;
  orders: OrderSummary[];
  sseConnected: boolean;
  isBusy: boolean;
  highlightedOrderId?: string | null;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewCheckout: () => void;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const ACTIVE_ORDER_STATUSES = new Set([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
]);

export function RightPanel({
  cart,
  orders,
  sseConnected,
  isBusy,
  highlightedOrderId,
  mobileOpen = false,
  onCloseMobile,
  onUpdateQuantity,
  onClearCart,
  onPreviewCheckout,
  onCancelOrder,
}: RightPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const hasActiveOrder = orders.some((o) => ACTIVE_ORDER_STATUSES.has(o.status));
  const cartIsEmpty = !cart || cart.empty;
  const prioritizeOrders = cartIsEmpty && hasActiveOrder;

  useEffect(() => {
    if (!highlightedOrderId || !panelRef.current) return;
    const escapedId = highlightedOrderId.replace(/"/g, '\\"');
    const target = panelRef.current.querySelector(
      `[data-order-id="${escapedId}"]`,
    );
    target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [highlightedOrderId]);

  const panelBody = (
    <div
      ref={panelRef}
      className="flex flex-col h-full bg-white border-l border-slate-200 overflow-y-auto"
    >
      {/* Sticky Header */}
      <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white/95 backdrop-blur z-10 shrink-0">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-[#FC8019]" />
          <span className="font-bold text-sm text-slate-900">
            {prioritizeOrders ? 'Live Order Tracker' : 'Live Cart & Tracker'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
              sseConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <Radio
              className={`w-3 h-3 ${sseConnected ? 'text-[#16A34A]' : 'text-amber-600'}`}
            />
            {sseConnected ? 'SSE Live' : 'Reconnecting'}
          </span>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close live panel"
              className="lg:hidden rounded-lg p-1 text-slate-500 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-6">
        {prioritizeOrders ? (
          <>
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Live Order Stepper ({orders.length})
                </span>
              </div>
              <LiveOrderTracker
                orders={orders}
                highlightedOrderId={highlightedOrderId}
                onCancelOrder={onCancelOrder}
              />
            </section>

            <section className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Active Cart
              </div>
              <LiveCartPanel
                cart={cart}
                isBusy={isBusy}
                onUpdateQuantity={onUpdateQuantity}
                onClearCart={onClearCart}
                onPreviewCheckout={onPreviewCheckout}
              />
            </section>
          </>
        ) : (
          <>
            <section className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Active Cart
              </div>
              <LiveCartPanel
                cart={cart}
                isBusy={isBusy}
                onUpdateQuantity={onUpdateQuantity}
                onClearCart={onClearCart}
                onPreviewCheckout={onPreviewCheckout}
              />
            </section>

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Live Order Tracker ({orders.length})
                </span>
              </div>
              <LiveOrderTracker
                orders={orders}
                highlightedOrderId={highlightedOrderId}
                onCancelOrder={onCancelOrder}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Right Panel (340px) */}
      <aside className="hidden lg:block w-[340px] xl:w-[360px] shrink-0 h-full">
        {panelBody}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-[340px] max-w-[92vw] h-full shadow-2xl">
            {panelBody}
          </aside>
        </div>
      )}
    </>
  );
}
