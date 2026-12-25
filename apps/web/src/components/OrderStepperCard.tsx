'use client';

import React, { useState } from 'react';
import {
  Check,
  Clock,
  Package,
  Truck,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import type { OrderSummary } from '@/types/twiggy';

const STEPS: Array<{
  key: OrderSummary['status'];
  label: string;
}> = [
  { key: 'PLACED', label: 'Placed' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

interface OrderStepperCardProps {
  order: OrderSummary;
  onCancel?: (orderId: string) => Promise<void>;
  compact?: boolean;
}

export function OrderStepperCard({
  order,
  onCancel,
  compact = false,
}: OrderStepperCardProps) {
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const isCancelled = order.status === 'CANCELLED';
  const currentIdx = STEPS.findIndex((s) => s.key === order.status);
  const canCancel =
    (order.status === 'PLACED' || order.status === 'ACCEPTED') &&
    Boolean(onCancel);

  async function handleCancel() {
    if (!onCancel) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await onCancel(order.orderId);
    } catch (err) {
      setCancelError(
        err instanceof Error ? err.message : 'Unable to cancel order',
      );
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div
      className={`rounded-xl border ${
        isCancelled
          ? 'border-rose-500/30 bg-rose-950/20'
          : order.status === 'DELIVERED'
            ? 'border-emerald-500/30 bg-emerald-950/20'
            : 'border-indigo-500/30 bg-slate-900/80'
      } ${compact ? 'p-3' : 'p-4'} space-y-3`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isCancelled ? (
              <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : order.status === 'OUT_FOR_DELIVERY' ? (
              <Truck className="w-4 h-4 text-amber-400 shrink-0" />
            ) : order.status === 'PREPARING' ? (
              <UtensilsCrossed className="w-4 h-4 text-indigo-400 shrink-0" />
            ) : (
              <Package className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="font-semibold text-sm text-slate-100 truncate">
              {order.restaurant?.name ?? order.restaurant?.id ?? 'Order'}
            </span>
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
            #{order.orderId.slice(0, 8)} • ₹{order.totalAmount}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isCancelled && order.status !== 'DELIVERED' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[11px] text-indigo-300">
              <Clock className="w-3 h-3" />
              {order.remainingEtaMins}m left
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium border ${
              isCancelled
                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                : order.status === 'DELIVERED'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
            }`}
          >
            {order.status.replace(/_/g, ' ')}
          </span>
        </div>
      </div>

      {!isCancelled && (
        <div className="grid grid-cols-5 gap-1.5 pt-1">
          {STEPS.map((step, idx) => {
            const done = currentIdx > idx || order.status === 'DELIVERED';
            const active = currentIdx === idx && order.status !== 'DELIVERED';
            return (
              <div key={step.key} className="flex flex-col items-center gap-1">
                <div
                  className={`w-full h-1.5 rounded-full transition-colors ${
                    done
                      ? 'bg-emerald-500'
                      : active
                        ? 'bg-indigo-400 animate-pulse'
                        : 'bg-slate-800'
                  }`}
                />
                <span
                  className={`text-[10px] text-center leading-tight ${
                    done
                      ? 'text-emerald-300 font-medium'
                      : active
                        ? 'text-indigo-200 font-semibold'
                        : 'text-slate-500'
                  }`}
                >
                  {done && <Check className="inline w-2.5 h-2.5 mr-0.5" />}
                  {step.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {Array.isArray(order.items) && order.items.length > 0 && (
        <div className="text-xs text-slate-300 space-y-0.5 border-t border-slate-800/80 pt-2">
          {order.items.map((item, i) => (
            <div key={`${item.dishId}-${i}`} className="flex justify-between">
              <span className="truncate">
                {item.quantity}x {item.dishName}
              </span>
              <span className="text-slate-400 shrink-0 ml-2">
                ₹{item.unitPrice * item.quantity}
              </span>
            </div>
          ))}
        </div>
      )}

      {cancelError && (
        <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
          {cancelError}
        </div>
      )}

      {canCancel && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={cancelling}
            onClick={handleCancel}
            className="text-xs px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15 disabled:opacity-50 transition-colors"
          >
            {cancelling ? 'Cancelling...' : 'Cancel Order'}
          </button>
        </div>
      )}
    </div>
  );
}
