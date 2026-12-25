'use client';

import React, { useEffect, useState } from 'react';
import {
  CANONICAL_ALLERGENS,
  DIET_TYPES,
  SUPPORTED_CITIES,
  type UserDiet,
} from '@twiggy/shared';
import { ShieldCheck, X } from 'lucide-react';
import { formatApiErrorMessage } from '@/lib/mcp-parsers';
import type { UserProfile } from '@/types/twiggy';
import { FssaiBadge } from './chat/FssaiBadge';

interface ProfileModalProps {
  profile: UserProfile;
  apiBase: string;
  token: string;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
}

const DIET_LABELS: Record<UserDiet, string> = {
  veg: 'Pure Veg',
  jain: 'Jain Strict',
  eggetarian: 'Eggetarian',
  nonveg: 'Non-Veg',
};

export function ProfileModal({
  profile,
  apiBase,
  token,
  onClose,
  onUpdated,
}: ProfileModalProps) {
  const [city, setCity] = useState(profile.city);
  const [address, setAddress] = useState(profile.address);
  const [diet, setDiet] = useState<UserDiet>(profile.diet);
  const [allergens, setAllergens] = useState<string[]>(profile.allergens);
  const [budgetInput, setBudgetInput] = useState<string>(String(profile.budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const parsedBudget = Math.round(Number(budgetInput));
    if (!Number.isFinite(parsedBudget) || parsedBudget < 50 || parsedBudget > 100000) {
      setError('Soft budget must be between ₹50 and ₹1,00,000.');
      setSaving(false);
      return;
    }

    try {
      const res = await fetch(`${apiBase}/api/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          city,
          address: address.trim(),
          diet,
          allergens,
          budget: parsedBudget,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(formatApiErrorMessage(data, 'Failed to update profile'));
      }
      onUpdated(data.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guardrails and Delivery Profile"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-[#FFF7ED]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#FC8019]" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Guardrails & Delivery Profile
              </h2>
              <p className="text-[11px] text-slate-600">
                Enforced deterministically in MCP tool code on every call.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="rounded-lg p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white/80"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              City
            </label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
            >
              {SUPPORTED_CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Switching cities clears any active cart from your previous city.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Delivery Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Dietary Preference
            </label>
            <div className="grid grid-cols-2 gap-2">
              {DIET_TYPES.map((d) => {
                const active = diet === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDiet(d)}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#FC8019] bg-[#FFF7ED] text-slate-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <FssaiBadge dietType={d} isJain={d === 'jain'} />
                    <span>{DIET_LABELS[d]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Soft Meal Budget (₹)
            </label>
            <input
              type="number"
              min={50}
              max={100000}
              step={1}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:outline-none focus:border-[#FC8019]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Blocked Allergens
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CANONICAL_ALLERGENS.map((item) => {
                const selected = allergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleAllergen(item)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      selected
                        ? 'bg-rose-50 border-rose-300 text-rose-700'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {selected ? '✕ ' : ''}
                    {item.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#FC8019] hover:bg-[#FF5200] text-white font-semibold disabled:opacity-50 transition-colors"
            >
              {saving ? 'Saving...' : 'Apply Guardrails'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
