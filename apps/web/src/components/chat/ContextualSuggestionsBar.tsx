'use client';

import React from 'react';
import {
  CloudRain,
  Clock,
  Flame,
  Loader2,
  Moon,
  Plus,
  Snowflake,
  Sparkles,
  Sun,
  Sunrise,
  Utensils,
} from 'lucide-react';
import type { TimeSlot, WeatherCondition } from '@twiggy/shared';
import type { ContextualSuggestionsPayload } from '@/types/twiggy';
import { FssaiBadge } from './FssaiBadge';

interface ContextualSuggestionsBarProps {
  data: ContextualSuggestionsPayload | null;
  loading: boolean;
  weatherOverride: WeatherCondition | '';
  timeSlotOverride: TimeSlot | '';
  onChangeWeatherOverride: (val: WeatherCondition | '') => void;
  onChangeTimeSlotOverride: (val: TimeSlot | '') => void;
  onAddDish: (dishId: string) => Promise<void>;
  onAskGenie: (prompt: string) => void;
}

function WeatherIcon({ condition }: { condition: WeatherCondition }) {
  switch (condition) {
    case 'rainy':
      return <CloudRain className="w-4 h-4 text-sky-600" />;
    case 'hot':
      return <Sun className="w-4 h-4 text-amber-500" />;
    case 'cold':
      return <Snowflake className="w-4 h-4 text-cyan-600" />;
    default:
      return <Sparkles className="w-4 h-4 text-[#FC8019]" />;
  }
}

function TimeIcon({ slot }: { slot: TimeSlot }) {
  switch (slot) {
    case 'breakfast':
      return <Sunrise className="w-3.5 h-3.5 text-amber-600" />;
    case 'late_night':
      return <Moon className="w-3.5 h-3.5 text-indigo-600" />;
    default:
      return <Utensils className="w-3.5 h-3.5 text-[#FC8019]" />;
  }
}

export function ContextualSuggestionsBar({
  data,
  loading,
  weatherOverride,
  timeSlotOverride,
  onChangeWeatherOverride,
  onChangeTimeSlotOverride,
  onAddDish,
  onAskGenie,
}: ContextualSuggestionsBarProps) {
  const [addingId, setAddingId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  async function handleQuickAdd(dishId: string) {
    setAddingId(dishId);
    setErrorMsg(null);
    try {
      await onAddDish(dishId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to add suggested dish.',
      );
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div className="max-w-2xl mx-auto rounded-3xl border border-orange-200/80 bg-gradient-to-br from-[#FFF7ED] via-white to-orange-50/40 p-4 sm:p-5 shadow-xs space-y-3.5">
      {/* Header + Live/Demo Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white border border-orange-200 flex items-center justify-center shrink-0">
            {data ? (
              <WeatherIcon condition={data.context.weather_condition} />
            ) : (
              <Sparkles className="w-4 h-4 text-[#FC8019]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-extrabold text-slate-900">
                {data
                  ? `${Math.round(data.context.temp_c)}°C ${data.context.weather_description}`
                  : 'Weather & Time Picks'}
              </span>
              {data && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white border border-orange-200 px-2 py-0.5 text-[10px] font-bold text-[#C2410C]">
                  <TimeIcon slot={data.context.time_slot} />
                  {data.context.time_label} • {data.context.local_time_ist}
                </span>
              )}
              {data?.context.is_override && (
                <span className="rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                  Demo Mode
                </span>
              )}
            </div>
            {data && (
              <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                {data.headline}
                <span className="text-slate-400"> • {data.headline_hinglish}</span>
              </p>
            )}
          </div>
        </div>

        {/* Weather / Time Override Selectors */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <select
            aria-label="Weather condition mode"
            value={weatherOverride}
            onChange={(e) =>
              onChangeWeatherOverride(e.target.value as WeatherCondition | '')
            }
            className="rounded-xl border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#FC8019]"
          >
            <option value="">Live Weather</option>
            <option value="rainy">🌧️ Rainy</option>
            <option value="hot">☀️ Hot (37°C)</option>
            <option value="cold">❄️ Cold (15°C)</option>
            <option value="pleasant">🌤️ Pleasant</option>
          </select>

          <select
            aria-label="Time of day mode"
            value={timeSlotOverride}
            onChange={(e) =>
              onChangeTimeSlotOverride(e.target.value as TimeSlot | '')
            }
            className="rounded-xl border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-[#FC8019]"
          >
            <option value="">Live Time (IST)</option>
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="evening_snack">Evening Snack</option>
            <option value="dinner">Dinner</option>
            <option value="late_night">Late Night</option>
          </select>
        </div>
      </div>

      {errorMsg && (
        <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
          {errorMsg}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
          <Loader2 className="w-4 h-4 animate-spin text-[#FC8019]" />
          <span>Checking local weather &amp; safe dishes...</span>
        </div>
      ) : data && data.suggestions.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {data.suggestions.slice(0, 4).map((item) => {
            const busy = addingId === item.id;
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white hover:border-[#FDBA74] p-3 flex flex-col justify-between gap-2 transition-all"
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <div className="mt-0.5">
                        <FssaiBadge
                          dietType={item.diet_type}
                          isJain={item.is_jain}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {item.restaurant_name} • {item.restaurant_cuisine}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-extrabold text-slate-900 shrink-0">
                      ₹{item.price}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-slate-600">
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 border border-orange-200 px-2 py-0.5 font-semibold text-[#C2410C]">
                      {item.reason}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-slate-500">
                      <Clock className="w-3 h-3 text-[#FC8019]" />
                      {item.eta_mins}m
                    </span>
                    {item.spice_level >= 3 && (
                      <span className="inline-flex items-center gap-0.5 text-orange-700">
                        <Flame className="w-3 h-3" />
                        Spicy
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() =>
                      onAskGenie(
                        `Order ${item.name} (${item.id}) from ${item.restaurant_name}`,
                      )
                    }
                    className="text-[11px] font-semibold text-slate-500 hover:text-[#FF5200] transition-colors"
                  >
                    Ask Genie →
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleQuickAdd(item.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FC8019] hover:text-white hover:border-[#FC8019] px-2.5 py-1 text-[11px] font-bold text-[#C2410C] transition-colors"
                  >
                    {busy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Plus className="w-3 h-3" />
                    )}
                    Add
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
