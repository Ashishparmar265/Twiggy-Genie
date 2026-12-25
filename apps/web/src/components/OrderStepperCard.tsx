'use client';

import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Lock,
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
  { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
  { key: 'DELIVERED', label: 'Delivered' },
];

interface OrderStepperCardProps {
  order: OrderSummary;
  onCancel?: (orderId: string) => Promise<void>;
  compact?: boolean;
  highlighted?: boolean;
}

export function OrderStepperCard({
  order,
  onCancel,
  compact = false,
  highlighted = false,
}: OrderStepperCardProps) {
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const isCancelled = order.status === 'CANCELLED';
  const isDelivered = order.status === 'DELIVERED';
  const currentIdx = STEPS.findIndex((s) => s.key === order.status);
  const canCancel =
    (order.status === 'PLACED' || order.status === 'ACCEPTED') &&
    Boolean(onCancel);
  const passedCancelWindow =
    order.status === 'PREPARING' || order.status === 'OUT_FOR_DELIVERY';

  async function handleCancel() {
    if (!onCancel || !canCancel) return;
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
      data-order-id={order.orderId}
      className={`rounded-2xl border transition-all ${
        highlighted
          ? 'ring-2 ring-[#FC8019]/50 border-[#FC8019]'
          : isCancelled
            ? 'border-rose-200 bg-rose-50/50'
            : isDelivered
              ? 'border-emerald-200 bg-emerald-50/40'
              : 'border-slate-200 bg-white shadow-2xs'
      } ${compact ? 'p-3' : 'p-4'} space-y-3`}
    >
      {/* Top Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isCancelled
                  ? 'bg-rose-100 text-[#DC2626]'
                  : isDelivered
                    ? 'bg-emerald-100 text-[#16A34A]'
                    : 'bg-[#FFF7ED] text-[#FF5200]'
              }`}
            >
              {isCancelled ? (
                <XCircle className="w-4 h-4" />
              ) : isDelivered ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : order.status === 'OUT_FOR_DELIVERY' ? (
                <Truck className="w-4 h-4" />
              ) : order.status === 'PREPARING' ? (
                <UtensilsCrossed className="w-4 h-4" />
              ) : (
                <Package className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="font-bold text-xs text-slate-900 truncate">
                {order.restaurant?.name ?? order.restaurant?.id ?? 'Order'}
              </div>
              <div className="font-mono text-[10px] text-slate-500 mt-0.5 truncate">
                #{order.orderId.slice(0, 8)} • ₹{order.totalAmount}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
              isCancelled
                ? 'bg-rose-100 text-rose-800 border-rose-200'
                : isDelivered
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]'
            }`}
          >
            {order.status.replace(/_/g, ' ')}
          </span>
          {!isCancelled && !isDelivered && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600">
              <Clock className="w-3 h-3 text-[#FC8019]" />
              {order.remainingEtaMins}m left
            </span>
          )}
        </div>
      </div>

      {/* 5-Stage Progress Stepper */}
      {!isCancelled && (
        <div className="space-y-1.5 pt-0.5">
          <div className="grid grid-cols-5 gap-1">
            {STEPS.map((step, idx) => {
              const done = currentIdx > idx || isDelivered;
              const active = currentIdx === idx && !isDelivered;
              return (
                <div key={step.key} className="flex flex-col items-center gap-1">
                  <div
                    className={`w-full h-1.5 rounded-full transition-colors ${
                      done
                        ? 'bg-[#16A34A]'
                        : active
                          ? 'bg-[#FF5200] animate-pulse'
                          : 'bg-slate-200'
                    }`}
                  />
                  <span
                    className={`text-[9.5px] text-center leading-tight ${
                      done
                        ? 'text-[#15803D] font-bold'
                        : active
                          ? 'text-[#C2410C] font-extrabold'
                          : 'text-slate-400 font-medium'
                    }`}
                  >
                    {done && <Check className="inline w-2.5 h-2.5 mr-0.5" />}
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Items List */}
      {Array.isArray(order.items) && order.items.length > 0 && (
        <div className="text-xs text-slate-700 space-y-1 border-t border-slate-100 pt-2">
          {order.items.map((item, i) => (
            <div key={`${item.dishId}-${i}`} className="flex justify-between gap-2">
              <span className="truncate">
                <span className="font-semibold">{item.quantity}×</span>{' '}
                {item.dishName}
              </span>
              <span className="text-slate-500 font-medium shrink-0">
                ₹{item.unitPrice * item.quantity}
              </span>
            </div>
          ))}
        </div>
      )}

      {isCancelled && order.cancellation_reason && (
        <div className="text-[11px] text-rose-800 bg-rose-100/60 border border-rose-200 rounded-lg px-2.5 py-1.5">
          Reason: {order.cancellation_reason}
        </div>
      )}

      {cancelError && (
        <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
          {cancelError}
        </div>
      )}

      {/* Cancel Order Button: active in PLACED/ACCEPTED, automatically disabled after ACCEPTED */}
      {!isCancelled && !isDelivered && onCancel && (
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <span className="text-[10px] text-slate-400">
            {canCancel
              ? 'Cancellable until kitchen starts preparing'
              : 'Kitchen preparing — cancellation disabled'}
          </span>
          <button
            type="button"
            disabled={!canCancel || cancelling || passedCancelWindow}
            onClick={() => void handleCancel()}
            title={
              passedCancelWindow
                ? 'Cancellation is disabled once order passes ACCEPTED'
                : 'Cancel this order'
            }
            className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
              canCancel
                ? 'border-rose-300 bg-white text-rose-700 hover:bg-rose-50'
                : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            {!canCancel && <Lock className="w-3 h-3" />}
            {cancelling ? 'Cancelling...' : 'Cancel Order'}
          </button>
        </div>
      )}
    </div>
  );
}
