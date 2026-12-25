'use client';

import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Users, X } from 'lucide-react';
import type { GroupOrderSummary } from '@/types/twiggy';

interface GroupOrderModalProps {
  apiBase: string;
  token: string;
  city: string;
  onClose: () => void;
  onCreated: (group: GroupOrderSummary) => void;
}

export function GroupOrderModal({
  apiBase,
  token,
  city,
  onClose,
  onCreated,
}: GroupOrderModalProps) {
  const [title, setTitle] = useState('Friends Group Order');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<GroupOrderSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareUrl =
    created && typeof window !== 'undefined'
      ? `${window.location.origin}/group/${created.share_code}`
      : created
        ? `/group/${created.share_code}`
        : '';

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/group-orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: title.trim() || 'Friends Group Order',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to create group order.');
      }
      const group = data as GroupOrderSummary;
      setCreated(group);
      onCreated(group);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to start group order.',
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#FFF7ED] border border-orange-200 flex items-center justify-center">
              <Users className="w-4 h-4 text-[#FC8019]" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Group Order with Friends
              </h2>
              <p className="text-[11px] text-slate-500">
                Share a live link in {city} — everyone adds items, split auto-calculated
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!created ? (
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Group Order Name
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={80}
                placeholder="e.g., Friday Office Lunch"
                className="w-full rounded-xl border border-slate-200 bg-[#FAFAFA] px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-[#FC8019] focus:bg-white"
              />
            </div>

            {error && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] text-xs font-bold text-white shadow-xs disabled:opacity-50"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Create Share Link
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
              <div className="text-xs font-bold text-emerald-900">
                Group Room Ready! Code:{' '}
                <span className="font-mono">{created.share_code}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="flex-1 rounded-xl border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <a
                href={`/group/${created.share_code}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FF5200] hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Shared Room
              </a>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-900 text-xs font-bold text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
