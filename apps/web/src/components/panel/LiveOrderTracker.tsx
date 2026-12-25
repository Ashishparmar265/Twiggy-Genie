'use client';

import React from 'react';
import { PackageCheck } from 'lucide-react';
import type { OrderSummary } from '@/types/twiggy';
import { OrderStepperCard } from '../OrderStepperCard';

interface LiveOrderTrackerProps {
  orders: OrderSummary[];
  highlightedOrderId?: string | null;
  onCancelOrder: (orderId: string) => Promise<void>;
}

export function LiveOrderTracker({
  orders,
  highlightedOrderId,
  onCancelOrder,
}: LiveOrderTrackerProps) {
  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center space-y-1.5">
        <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-slate-400">
          <PackageCheck className="w-4 h-4" />
        </div>
        <div className="text-xs font-semibold text-slate-600">
          No orders tracked yet
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Once you confirm an order, live SSE transitions (Placed → Accepted → Preparing → Out for Delivery → Delivered) stream here automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map((order) => (
        <OrderStepperCard
          key={order.orderId}
          order={order}
          highlighted={highlightedOrderId === order.orderId}
          onCancel={onCancelOrder}
        />
      ))}
    </div>
  );
}

