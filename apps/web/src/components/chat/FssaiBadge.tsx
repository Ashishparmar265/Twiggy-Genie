'use client';

import React from 'react';

interface FssaiBadgeProps {
  dietType: string;
  isJain?: boolean;
  showLabel?: boolean;
  size?: 'sm' | 'md';
}

export function FssaiBadge({
  dietType,
  isJain = false,
  showLabel = false,
  size = 'sm',
}: FssaiBadgeProps) {
  const normalized = dietType.toLowerCase();
  const isVeg = normalized === 'veg' || normalized === 'jain';
  const isEgg = normalized === 'egg' || normalized === 'eggetarian';
  const boxSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const dotSize = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';

  const borderColor = isVeg
    ? 'border-[#16A34A]'
    : isEgg
      ? 'border-[#D97706]'
      : 'border-[#DC2626]';

  const fillColor = isVeg
    ? 'bg-[#16A34A]'
    : isEgg
      ? 'bg-[#D97706]'
      : 'bg-[#DC2626]';

  const labelText =
    normalized === 'jain'
      ? 'Jain'
      : isVeg
        ? 'Veg'
        : isEgg
          ? 'Egg'
          : 'Non-Veg';

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      <span
        title={labelText}
        aria-label={labelText}
        className={`inline-flex items-center justify-center rounded-[3px] border-[1.5px] bg-white ${boxSize} ${borderColor}`}
      >
        {!isVeg && !isEgg ? (
          <span
            className="w-0 h-0 border-l-[3.5px] border-l-transparent border-r-[3.5px] border-r-transparent border-b-[6px] border-b-[#DC2626]"
          />
        ) : (
          <span className={`rounded-full ${dotSize} ${fillColor}`} />
        )}
      </span>

      {showLabel && (
        <span
          className={`text-[11px] font-semibold ${
            isVeg
              ? 'text-[#15803D]'
              : isEgg
                ? 'text-[#B45309]'
                : 'text-[#B91C1C]'
          }`}
        >
          {labelText}
        </span>
      )}

      {(isJain || normalized === 'jain') &&
        !(normalized === 'jain' && showLabel) && (
        <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-[#D97706] leading-none">
          Jain
        </span>
      )}
    </span>
  );
}

