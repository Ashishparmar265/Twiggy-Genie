'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Clock,
  ExternalLink,
  Flame,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Store,
} from 'lucide-react';
import type { DishCardItem } from '@/types/twiggy';
import { FssaiBadge } from './FssaiBadge';

interface DishCardListProps {
  dishes: DishCardItem[];
  currentCity?: string;
  onAddDish?: (dishId: string, replaceCart?: boolean) => Promise<void>;
  onViewMenu?: (restaurantId: string, restaurantName: string) => void;
}

type SortMode = 'default' | 'rating' | 'eta' | 'price';

function spiceLabel(level: number): string {
  if (level <= 0) return 'No spice';
  if (level <= 2) return 'Mild';
  if (level === 3) return 'Medium';
  return 'Spicy';
}

export function DishCardList({
  dishes,
  currentCity,
  onAddDish,
  onViewMenu,
}: DishCardListProps) {
  const [sortMode, setSortMode] = useState<SortMode>('default');
  const [jainOnly, setJainOnly] = useState(false);

  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [conflictById, setConflictById] = useState<Record<string, boolean>>({});

  const hasJainOption = useMemo(
    () => dishes.some((d) => d.is_jain === true),
    [dishes],
  );

  const processedDishes = useMemo(() => {
    const filtered = jainOnly ? dishes.filter((d) => d.is_jain) : [...dishes];
    if (sortMode === 'rating') {
      filtered.sort((a, b) => b.rating - a.rating);
    } else if (sortMode === 'eta') {
      filtered.sort(
        (a, b) => (a.eta_mins ?? a.prep_time_mins) - (b.eta_mins ?? b.prep_time_mins),
      );
    } else if (sortMode === 'price') {
      filtered.sort((a, b) => a.price - b.price);
    }
    return filtered.slice(0, 12);
  }, [dishes, jainOnly, sortMode]);

  if (dishes.length === 0) return null;

  async function handleQuickAdd(dish: DishCardItem, replaceCart = false) {
    if (!onAddDish) return;
    setAddingId(dish.id);
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[dish.id];
      return next;
    });
    setConflictById((prev) => {
      const next = { ...prev };
      delete next[dish.id];
      return next;
    });

    try {
      await onAddDish(dish.id, replaceCart);
      setAddedIds((prev) => ({ ...prev, [dish.id]: true }));
      setTimeout(() => {
        setAddedIds((prev) => ({ ...prev, [dish.id]: false }));
      }, 1800);
    } catch (err) {
      const typedErr = err as Error & { code?: string };
      const message = typedErr.message || 'Blocked by safety guardrail';
      const isConflict =
        typedErr.code === 'CART_RESTAURANT_CONFLICT' ||
        /replace_cart|currently contains items from/i.test(message);

      setErrorById((prev) => ({ ...prev, [dish.id]: message }));
      if (isConflict) {
        setConflictById((prev) => ({ ...prev, [dish.id]: true }));
      }
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Verified Matches ({processedDishes.length}
          {processedDishes.length !== dishes.length ? ` of ${dishes.length}` : ''})
        </span>

        {dishes.length >= 2 && (
          <div className="flex items-center gap-1 flex-wrap">
            <ArrowUpDown className="w-3 h-3 text-slate-400 mr-0.5" />
            {(
              [
                ['default', 'Best Match'],
                ['rating', 'Top Rated'],
                ['eta', 'Fastest'],
                ['price', 'Lowest ₹'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSortMode(id)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border transition-colors ${
                  sortMode === id
                    ? 'bg-[#FFF7ED] border-[#FC8019] text-[#C2410C]'
                    : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}

            {hasJainOption && (
              <button
                type="button"
                onClick={() => setJainOnly((prev) => !prev)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border transition-colors ${
                  jainOnly
                    ? 'bg-amber-50 border-amber-400 text-[#B45309]'
                    : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                }`}
              >
                Jain Only
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex gap-2.5 overflow-x-auto pb-1.5 snap-x">
        {processedDishes.map((dish) => {
          const isClosed = dish.restaurant_is_open === false;
          const isBlocked = dish.is_safe === false || dish.is_available === false;
          const isOtherCity = Boolean(
            currentCity &&
              dish.restaurant_city &&
              currentCity.toLowerCase() !== dish.restaurant_city.toLowerCase(),
          );
          const disabled = isClosed || isBlocked || isOtherCity;
          const isAdding = addingId === dish.id;
          const isAdded = Boolean(addedIds[dish.id]);
          const cardError = errorById[dish.id];
          const hasConflict = Boolean(conflictById[dish.id]);
          const canViewMenu = Boolean(
            dish.restaurant_id && onViewMenu && !isClosed,
          );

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
                  {canViewMenu ? (
                    <button
                      type="button"
                      onClick={() =>
                        onViewMenu?.(
                          dish.restaurant_id!,
                          dish.restaurant_name ?? dish.restaurant_id!,
                        )
                      }
                      title={`View full menu for ${dish.restaurant_name ?? dish.restaurant_id}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-[#FF5200] truncate group transition-colors"
                    >
                      <Store className="w-3 h-3 text-[#FC8019] shrink-0" />
                      <span className="truncate group-hover:underline">
                        {dish.restaurant_name ?? dish.restaurant_id}
                      </span>
                      <ExternalLink className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 truncate">
                      <Store className="w-3 h-3 text-[#FC8019] shrink-0" />
                      <span className="truncate">
                        {dish.restaurant_name ?? dish.restaurant_id}
                      </span>
                    </span>
                  )}

                  {isClosed ? (
                    <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 shrink-0">
                      Closed
                    </span>
                  ) : isOtherCity ? (
                    <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 shrink-0">
                      {dish.restaurant_city}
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
                      onClick={() => void handleQuickAdd(dish, false)}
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
                  <div className="text-[10px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 space-y-1.5">
                    <div>{cardError}</div>
                    {hasConflict && (
                      <button
                        type="button"
                        disabled={isAdding}
                        onClick={() => void handleQuickAdd(dish, true)}
                        className="w-full inline-flex items-center justify-center gap-1 rounded-md bg-[#FC8019] hover:bg-[#FF5200] text-white font-bold px-2 py-1 text-[10px] transition-colors"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        Replace cart &amp; add
                      </button>
                    )}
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
