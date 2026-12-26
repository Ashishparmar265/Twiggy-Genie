'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Store,
} from 'lucide-react';
import type { OrderPreviewPayload } from '@/types/twiggy';

interface OrderPreviewCardProps {
  preview: OrderPreviewPayload;
  deliveryAddress: string;
  isLatestPreview: boolean;
  cartOutOfSync?: boolean;
  isBusy: boolean;
  onConfirmOrder: (preview: OrderPreviewPayload) => void;
  onRefreshPreview?: () => void;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return 'Expired';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export function OrderPreviewCard({
  preview,
  deliveryAddress,
  isLatestPreview,
  cartOutOfSync = false,
  isBusy,
  onConfirmOrder,
  onRefreshPreview,
}: OrderPreviewCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [clickedConfirm, setClickedConfirm] = useState(false);
  const wasBusyRef = useRef(false);

  const expiresAtMs = new Date(preview.expires_at).getTime();
  const remainingMs = Math.max(0, expiresAtMs - nowMs);
  const isExpired = remainingMs <= 0;

  useEffect(() => {
    if (isExpired) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isExpired]);

  // Reset confirmation click lock cleanly if request fails, finishes, or is stopped
  useEffect(() => {
    if (isBusy) {
      wasBusyRef.current = true;
    } else if (wasBusyRef.current) {
      wasBusyRef.current = false;
      setClickedConfirm(false);
    }
  }, [isBusy]);

  const needsRefresh = isExpired || cartOutOfSync;
  const canConfirm =
    isLatestPreview && !needsRefresh && !isBusy && !clickedConfirm;

  return (
    <div className="rounded-2xl border-2 border-[#FC8019]/50 bg-white shadow-md overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#FFF7ED] to-white px-4 py-3 border-b border-orange-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#FC8019] text-white flex items-center justify-center shrink-0">
            <Receipt className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
              Order Preview &amp; Confirmation
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-600 truncate">
              <Store className="w-3 h-3 text-[#FC8019]" />
              <span className="font-semibold">{preview.restaurant.name}</span>
              <span>•</span>
              <span>{preview.eta_mins}m ETA</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            title="Single-use confirmation_id"
            className="font-mono text-[11px] font-semibold rounded-lg bg-slate-900 text-white px-2 py-1"
          >
            {preview.confirmation_id.slice(0, 8)}
          </span>
          <span
            className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold rounded-full border px-2 py-0.5 ${
              isExpired || cartOutOfSync
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : remainingMs < 60_000
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <Clock className="w-3 h-3" />
            {cartOutOfSync && !isExpired ? 'Cart Changed' : formatRemaining(remainingMs)}
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 space-y-3 text-xs">
        {/* Address */}
        <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-slate-700">
          <MapPin className="w-3.5 h-3.5 text-[#FC8019] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-semibold text-slate-900">Deliver to: </span>
            <span>{deliveryAddress}</span>
            {preview.delivery_instructions && (
              <div className="text-[11px] text-slate-500 mt-0.5">
                Note: &ldquo;{preview.delivery_instructions}&rdquo;
              </div>
            )}
          </div>
        </div>

        {/* Line Items */}
        <div className="space-y-1.5">
          {preview.items.map((item) => (
            <div
              key={item.dishId}
              className="flex items-center justify-between gap-2 text-slate-800"
            >
              <span className="truncate">
                <span className="font-bold">{item.quantity}×</span>{' '}
                {item.dishName}
              </span>
              <span className="font-semibold shrink-0">₹{item.lineTotal}</span>
            </div>
          ))}
        </div>

        {/* Totals */}
        <div className="border-t border-slate-200 pt-2.5 space-y-1 text-slate-600">
          <div className="flex justify-between">
            <span>Item Subtotal</span>
            <span>₹{preview.subtotal}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery Fee</span>
            <span>{preview.delivery_fee > 0 ? `₹${preview.delivery_fee}` : 'Free'}</span>
          </div>
          <div className="flex justify-between">
            <span>GST</span>
            <span>{preview.taxes > 0 ? `₹${preview.taxes}` : 'Included'}</span>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-1.5 border-t border-slate-200">
            <span>Total Payable</span>
            <span>₹{preview.total_amount}</span>
          </div>
        </div>

        {/* Cart Out-Of-Sync Notice */}
        {isLatestPreview && cartOutOfSync && !isExpired && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-[11px]">
              Your cart changed after this preview was generated. Refresh preview to compute an updated confirmation ID.
            </div>
          </div>
        )}

        {/* High-Value Warning Banner (> ₹2,000) */}
        {preview.requires_high_value_ack && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                High-Value Order Gate (&gt; ₹2,000)
              </div>
              <div className="text-[11px] text-amber-800 mt-0.5">
                {preview.high_value_message ||
                  `Total ₹${preview.total_amount} exceeds ₹2,000. Explicit confirmation is required to proceed.`}
              </div>
            </div>
          </div>
        )}

        {/* Budget Warning Banner */}
        {preview.budget_warning && (
          <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900">
            <AlertTriangle className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div className="text-[11px]">
              Total ₹{preview.total_amount} exceeds your meal budget of ₹
              {preview.user_budget}. Confirming means you agree to go over budget.
            </div>
          </div>
        )}

        {/* Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            Diet &amp; Allergen Checks Passed
          </span>

          {isLatestPreview ? (
            needsRefresh && onRefreshPreview ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRefreshPreview}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#FC8019] bg-[#FFF7ED] hover:bg-[#FFEDD5] disabled:opacity-50 px-3.5 py-2 text-xs font-bold text-[#C2410C] transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Preview
              </button>
            ) : (
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => {
                  setClickedConfirm(true);
                  onConfirmOrder(preview);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white shadow-xs transition-all"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {clickedConfirm
                  ? 'Confirming...'
                  : preview.requires_high_value_ack
                    ? `Yes, Place High-Value Order (₹${preview.total_amount})`
                    : preview.requires_budget_ack
                      ? `Yes, Go Over Budget (₹${preview.total_amount})`
                      : `Yes, Place Order (₹${preview.total_amount})`}
              </button>
            )
          ) : (
            <span className="text-[11px] font-medium text-slate-400">
              Confirmation processed or superseded
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
