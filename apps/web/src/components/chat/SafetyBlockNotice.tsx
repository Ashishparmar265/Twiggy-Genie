'use client';

import React from 'react';
import { ShieldAlert } from 'lucide-react';

interface SafetyBlockNoticeProps {
  code?: string;
  reason?: string;
}

function humanizeCode(code?: string): string {
  switch (code) {
    case 'ALLERGEN_VIOLATION':
      return 'Blocked by Allergen Guardrail';
    case 'DIET_VIOLATION':
      return 'Blocked by Diet Guardrail';
    case 'RESTAURANT_CLOSED':
      return 'Blocked: Restaurant Closed';
    case 'CITY_MISMATCH':
      return 'Blocked: City Boundary Guardrail';
    case 'DISH_UNAVAILABLE':
      return 'Blocked: Dish Unavailable';
    case 'CART_RESTAURANT_CONFLICT':
      return 'Blocked: Single-Restaurant Cart Rule';
    case 'HIGH_VALUE_CONFIRMATION_REQUIRED':
      return 'Blocked: High-Value Gate (>₹2,000)';
    default:
      return 'Blocked by Diet/Allergen Guardrail';
  }
}

export function SafetyBlockNotice({ code, reason }: SafetyBlockNoticeProps) {
  return (
    <div className="rounded-xl border border-rose-200 bg-rose-50/85 px-3.5 py-2.5 flex items-start gap-2.5">
      <div className="w-7 h-7 rounded-lg bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0 mt-0.5">
        <ShieldAlert className="w-4 h-4 text-[#DC2626]" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-rose-900">
            {humanizeCode(code)}
          </span>
          {code && (
            <span className="font-mono text-[10px] font-semibold rounded-md bg-white border border-rose-200 px-1.5 py-0.5 text-rose-700">
              {code}
            </span>
          )}
        </div>
        {reason && (
          <p className="text-[11px] text-rose-800 leading-snug">{reason}</p>
        )}
      </div>
    </div>
  );
}

