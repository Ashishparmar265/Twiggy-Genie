'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  Unlock,
  Users,
} from 'lucide-react';
import type { GroupOrderSummary } from '@/types/twiggy';

interface GroupOrderCardProps {
  group: GroupOrderSummary;
  apiBase: string;
  token: string;
  onUpdated: (group: GroupOrderSummary) => void;
  onOrderPlaced?: () => void;
}

export function GroupOrderCard({
  group,
  apiBase,
  token,
  onUpdated,
  onOrderPlaced,
}: GroupOrderCardProps) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewConfirmationId, setPreviewConfirmationId] = useState<
    string | null
  >(null);
  const [requiresHighValueAck, setRequiresHighValueAck] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/group/${group.share_code}`
      : `/group/${group.share_code}`;

  async function handleCopy() {
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleToggleLock() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${apiBase}/api/group-orders/${group.share_code}/lock`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ locked: group.status === 'OPEN' }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Unable to update lock.');
      onUpdated(data as GroupOrderSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle lock.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${apiBase}/api/group-orders/${group.share_code}/preview`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Preview failed.');
      setPreviewConfirmationId(data.confirmation_id);
      setRequiresHighValueAck(Boolean(data.requires_high_value_ack));
      setHighValueChecked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlace() {
    if (!previewConfirmationId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${apiBase}/api/group-orders/${group.share_code}/place`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            confirmation_id: previewConfirmationId,
            high_value_confirmed: requiresHighValueAck ? highValueChecked : true,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Order placement failed.');
      setPreviewConfirmationId(null);
      if (data.group) onUpdated(data.group as GroupOrderSummary);
      onOrderPlaced?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Placement failed.');
    } finally {
      setBusy(false);
    }
  }

  const isPlaced = group.status === 'PLACED';

  return (
    <div className="rounded-2xl border border-orange-200 bg-white shadow-2xs overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-orange-100 bg-[#FFF7ED] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-[#FC8019] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900 truncate">
              {group.title}
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              {group.share_code} • {group.participants.length} friend
              {group.participants.length === 1 ? '' : 's'}
            </div>
          </div>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
            isPlaced
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : group.status === 'LOCKED'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-white border-orange-200 text-[#C2410C]'
          }`}
        >
          {group.status}
        </span>
      </div>

      <div className="p-3.5 space-y-3 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-orange-50 hover:border-orange-200 py-1.5 px-2 text-[11px] font-semibold text-slate-700 transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                Copied Link
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 text-[#FC8019]" />
                Copy Friend Link
              </>
            )}
          </button>
          <a
            href={`/group/${group.share_code}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 py-1.5 px-2.5 text-[11px] font-semibold text-slate-700"
          >
            <ExternalLink className="w-3 h-3" />
            Room
          </a>
        </div>

        {group.restaurant && (
          <div className="text-[11px] text-slate-600">
            Restaurant:{' '}
            <span className="font-bold text-slate-900">
              {group.restaurant.name}
            </span>
          </div>
        )}

        {group.participants.length > 0 && (
          <div className="space-y-1">
            {group.participants.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between text-[11px] bg-slate-50 rounded-lg px-2 py-1"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-semibold text-slate-800 truncate">
                    {p.display_name}
                    {p.is_host ? ' (Host)' : ''}
                  </span>
                  {p.is_ready && (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                  )}
                </div>
                <span className="font-bold text-slate-900 shrink-0">
                  ₹{p.share_total}
                </span>
              </div>
            ))}
          </div>
        )}

        {group.items.length > 0 && (
          <div className="border-t border-slate-100 pt-2 flex justify-between font-extrabold text-slate-900">
            <span>Group Total ({group.items.length} lines)</span>
            <span>₹{group.total_amount}</span>
          </div>
        )}

        {group.host_safety_warnings.length > 0 && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-2 text-[10px] text-amber-900 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 mt-0.5" />
            <span>
              Heads-up: {group.host_safety_warnings.length} friend item(s) differ from your personal diet/allergens.
            </span>
          </div>
        )}

        {error && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
            {error}
          </div>
        )}

        {!isPlaced && (group.status === 'OPEN' || group.status === 'LOCKED') && (
          <div className="space-y-2 pt-1">
            {previewConfirmationId ? (
              <div className="rounded-xl border border-[#FC8019] bg-[#FFF7ED] p-2.5 space-y-2">
                <div className="text-[11px] font-bold text-slate-900">
                  Confirm Group Checkout — ₹{group.total_amount}
                </div>
                {requiresHighValueAck && (
                  <label className="flex items-start gap-1.5 text-[11px] text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValueChecked}
                      onChange={(e) => setHighValueChecked(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm this high-value group order exceeds ₹2,000.
                    </span>
                  </label>
                )}
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={
                      busy || (requiresHighValueAck && !highValueChecked)
                    }
                    onClick={() => void handlePlace()}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 py-1.5 text-[11px] font-bold text-white"
                  >
                    {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                    Place Order
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPreviewConfirmationId(null)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-600"
                  >
                    Back
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleLock()}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
                >
                  {group.status === 'OPEN' ? (
                    <>
                      <Lock className="w-3 h-3" />
                      Lock
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3 h-3" />
                      Unlock
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={busy || group.items.length === 0}
                  onClick={() => void handlePreview()}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 disabled:opacity-45 py-1.5 px-3 text-[11px] font-bold text-white"
                >
                  {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                  Checkout Group (₹{group.total_amount})
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
