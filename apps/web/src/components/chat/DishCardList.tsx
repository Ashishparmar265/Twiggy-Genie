'use client';

import React, { useState } from 'react';
import {
  Check,
  Clock,
  Flame,
  Loader2,
  Plus,
  ShieldAlert,
  Star,
  Store,
} from 'lucide-react';
import type { DishCardItem } from '@/types/twiggy';
import { FssaiBadge } from './FssaiBadge';

interface DishCardListProps {
  dishes: DishCardItem[];
  onAddDish?: (dishId: string) => Promise<void>;
}

function spiceLabel(level: number): string {
  if (level <= 0) return 'No spice';
  if (level <= 2) return 'Mild';
  if (level === 3) return 'Medium';
  return 'Spicy';
}

export function DishCardList({ dishes, onAddDish }: DishCardListProps) {
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  if (dishes.length === 0) return null;

  const visibleDishes = dishes.slice(0, 8);

  async function handleQuickAdd(dish: DishCardItem) {
    if (!onAddDish) return;
    setAddingId(dish.id);
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[dish.id];
      return next;
    });

    try {
      await onAddDish(dish.id);
      setAddedIds((prev) => ({ ...prev, [dish.id]: true }));
      setTimeout(() => {
        setAddedIds((prev) => ({ ...prev, [dish.id]: false }));
      }, 1800);
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [dish.id]:
          err instanceof Error ? err.message : 'Blocked by safety guardrail',
      }));
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Verified Matches ({dishes.length})
        </span>
      </div>

      <div className="flex gap-2.5 overflow-x-auto pb-1.5 snap-x">
        {visibleDishes.map((dish) => {
          const isClosed = dish.restaurant_is_open === false;
          const isBlocked = dish.is_safe === false || dish.is_available === false;
          const disabled = isClosed || isBlocked;
          const isAdding = addingId === dish.id;
          const isAdded = Boolean(addedIds[dish.id]);
          const cardError = errorById[dish.id];

          return (
            <div
              key={`${dish.restaurant_id ?? ''}-${dish.id}`}
              className={`snap-start w-[228px] shrink-0 rounded-2xl border p-3 flex flex-col justify-between gap-2.5 transition-all ${
                disabled
                  ? 'border-slate-200 bg-slate-100/80 opacity-70'
                  : 'border-slate-200 bg-white hover:border-[#FDBA74] shadow-2xs'
              }`}
            >
              <div className="space-y-1.5">
                {/* Restaurant + Status */}
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 truncate">
                    <Store className="w-3 h-3 text-[#FC8019] shrink-0" />
                    <span className="truncate">
                      {dish.restaurant_name ?? dish.restaurant_id}
                    </span>
                  </span>
                  {isClosed ? (
                    <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 shrink-0">
                      Closed
                    </span>
                  ) : isBlocked ? (
                    <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 shrink-0">
                      Blocked
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 shrink-0">
                      <Star className="w-3 h-3 fill-emerald-600 text-emerald-600" />
                      {dish.rating.toFixed(1)}
                    </span>
                  )}
                </div>

                {/* Dish Title + FSSAI */}
                <div className="flex items-start gap-1.5">
                  <div className="mt-0.5">
                    <FssaiBadge
                      dietType={dish.diet_type}
                      isJain={dish.is_jain}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                      {dish.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                      {dish.id}
                      {dish.restaurant_cuisine ? ` • ${dish.restaurant_cuisine}` : ''}
                    </div>
                  </div>
                </div>

                {/* Metrics: ETA + Spice */}
                <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-slate-600 pt-0.5">
                  {dish.eta_mins !== undefined && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-50 border border-slate-200 px-1.5 py-0.5">
                      <Clock className="w-3 h-3 text-[#FC8019]" />
                      {dish.eta_mins}m
                    </span>
                  )}
                  <span
                    title={`Spice level ${dish.spice_level}/5`}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 ${
                      dish.spice_level >= 3
                        ? 'bg-orange-50 border-orange-200 text-[#C2410C]'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <Flame className="w-3 h-3" />
                    {spiceLabel(dish.spice_level)}
                  </span>
                </div>

                {/* Allergens or Blocked Reasons */}
                {dish.allergens && dish.allergens.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {dish.allergens.map((alg) => (
                      <span
                        key={alg}
                        className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                      >
                        {alg.replace('_', ' ')}
                      </span>
                    ))}
                  </div>
                )}

                {dish.blocked_reasons && dish.blocked_reasons.length > 0 && (
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-rose-700">
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {dish.blocked_reasons.join(', ')}
                    </span>
                  </div>
                )}
              </div>

              {/* Price & Quick Add */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-slate-900">
                    ₹{dish.price}
                  </span>
                  {onAddDish && (
                    <button
                      type="button"
                      disabled={disabled || isAdding}
                      onClick={() => void handleQuickAdd(dish)}
                      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold transition-colors ${
                        isAdded
                          ? 'bg-emerald-600 text-white'
                          : disabled
                            ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                            : 'bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FC8019] hover:text-white hover:border-[#FC8019] text-[#C2410C]'
                      }`}
                    >
                      {isAdding ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isAdded ? (
                        <>
                          <Check className="w-3 h-3" />
                          Added
                        </>
                      ) : (
                        <>
                          <Plus className="w-3 h-3" />
                          Add
                        </>
                      )}
                    </button>
                  )}
                </div>

                {cardError && (
                  <div className="text-[10px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                    {cardError}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
