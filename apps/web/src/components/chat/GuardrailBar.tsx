'use client';

import React from 'react';
import {
  Ban,
  Edit3,
  MapPin,
  Menu,
  PanelLeftOpen,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import type { LlmProviderName } from '@/lib/llm';
import type { UserProfile } from '@/types/twiggy';
import { FssaiBadge } from './FssaiBadge';

interface GuardrailBarProps {
  profile: UserProfile;
  provider: LlmProviderName;
  cartCount: number;
  sidebarCollapsed: boolean;
  onChangeProvider: (provider: LlmProviderName) => void;
  onEditProfile: () => void;
  onExpandSidebar: () => void;
  onOpenMobileMenu: () => void;
  onOpenMobileCart: () => void;
}

export function GuardrailBar({
  profile,
  provider,
  cartCount,
  sidebarCollapsed,
  onChangeProvider,
  onEditProfile,
  onExpandSidebar,
  onOpenMobileMenu,
  onOpenMobileCart,
}: GuardrailBarProps) {
  return (
    <header className="sticky top-0 z-20 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur px-3 sm:px-4 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {/* Mobile Left Drawer Toggle */}
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          {/* Desktop Expand Sidebar when collapsed */}
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={onExpandSidebar}
              title="Expand sidebar"
              className="hidden lg:inline-flex rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}

          {/* Persistent Guardrails Pill Strip */}
          <div className="relative min-w-0 flex-1">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-6">
              <button
                type="button"
                onClick={onEditProfile}
                title="Click to edit dietary guardrail"
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/70 px-2.5 py-1 text-xs font-semibold text-slate-800 shrink-0 transition-colors"
              >
                <FssaiBadge
                  dietType={profile.diet}
                  isJain={profile.diet === 'jain'}
                  showLabel
                />
              </button>

              {profile.allergens.length > 0 ? (
                <button
                  type="button"
                  onClick={onEditProfile}
                  title="Click to edit blocked allergens"
                  className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 hover:bg-rose-100/80 px-2.5 py-1 text-xs font-semibold text-rose-700 shrink-0 transition-colors"
                >
                  <Ban className="w-3 h-3 text-rose-600" />
                  <span>
                    No{' '}
                    {profile.allergens
                      .map((a) => a.replace('_', ' '))
                      .join(', ')}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onEditProfile}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 shrink-0 transition-colors"
                >
                  No Allergens
                </button>
              )}

              <button
                type="button"
                onClick={onEditProfile}
                title="Click to edit soft budget"
                className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-[#FFF7ED] hover:bg-[#FFEDD5] px-2.5 py-1 text-xs font-semibold text-[#C2410C] shrink-0 transition-colors"
              >
                <Wallet className="w-3 h-3 text-[#FC8019]" />
                <span>Max ₹{profile.budget}</span>
              </button>

              <button
                type="button"
                onClick={onEditProfile}
                title={`${profile.address} — click to edit city or address`}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 shrink-0 transition-colors"
              >
                <MapPin className="w-3 h-3 text-[#FC8019]" />
                <span>{profile.city}</span>
              </button>

              <button
                type="button"
                onClick={onEditProfile}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-[#FC8019] shrink-0 transition-colors"
              >
                <Edit3 className="w-3 h-3" />
                <span className="hidden sm:inline">Edit</span>
              </button>
            </div>
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-white to-transparent lg:hidden" />
          </div>
        </div>

        {/* Right Controls: LLM Switcher + Mobile Cart Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="LLM Provider"
            value={provider}
            onChange={(e) => onChangeProvider(e.target.value as LlmProviderName)}
            className="hidden sm:block text-xs font-medium rounded-xl border border-slate-200 bg-slate-50 hover:bg-white px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-[#FC8019]"
          >
            <option value="gemini">Gemini 3.5 Flash Lite</option>
            <option value="openai">GPT-4o Mini</option>
            <option value="groq">Groq Llama 3.3</option>
          </select>

          <button
            type="button"
            onClick={onOpenMobileCart}
            aria-label="Open live cart and tracker"
            className="lg:hidden relative inline-flex items-center gap-1.5 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] px-2.5 py-1.5 text-xs font-bold text-[#C2410C]"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-[#FC8019]" />
            <span>Cart</span>
            {cartCount > 0 && (
              <span className="rounded-full bg-[#FF5200] text-white px-1.5 py-0.2 text-[10px] leading-tight">
                {cartCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

