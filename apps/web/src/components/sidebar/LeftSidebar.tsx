'use client';

import React from 'react';
import {
  ChevronLeft,
  LogOut,
  MapPin,
  PlugZap,
  Plus,
  Settings2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  OrderHistorySummary,
  OrderSummary,
  UserProfile,
} from '@/types/twiggy';
import { FssaiBadge } from '../chat/FssaiBadge';
import { OrderHistory } from './OrderHistory';

interface LeftSidebarProps {
  profile: UserProfile;
  orders: OrderSummary[];
  history: OrderHistorySummary | null;
  collapsed: boolean;
  mobileOpen: boolean;
  selectedOrderId?: string | null;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onNewOrder: () => void;
  onSelectOrder: (orderId: string) => void;
  onReorder: (prompt: string) => void;
  onOpenProfile: () => void;
  onOpenMcpModal: () => void;
  onOpenGroupModal?: () => void;
  onLogout: () => void;
}

export function LeftSidebar({
  profile,
  orders,
  history,
  collapsed,
  mobileOpen,
  selectedOrderId,
  onToggleCollapse,
  onCloseMobile,
  onNewOrder,
  onSelectOrder,
  onReorder,
  onOpenProfile,
  onOpenMcpModal,
  onOpenGroupModal,
  onLogout,
}: LeftSidebarProps) {
  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 select-none">
      {/* Brand Header */}
      <div className="h-14 shrink-0 px-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white flex items-center justify-center shadow-xs shrink-0">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold tracking-tight text-slate-900 leading-none">
              Twiggy Genie
            </div>
            <div className="text-[10px] font-medium text-slate-500 mt-1 truncate">
              AI Food Concierge • MCP
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          title="Collapse sidebar"
          className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation drawer"
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary CTA: + New Order & Group Order */}
      <div className="p-3 border-b border-slate-100 space-y-2">
        <button
          type="button"
          onClick={() => {
            onNewOrder();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#FC8019] hover:bg-[#FF5200] text-white font-semibold text-xs py-2.5 px-3 shadow-xs transition-colors"
        >
          <Plus className="w-4 h-4" />
          New Order Chat
        </button>

        {onOpenGroupModal && (
          <button
            type="button"
            onClick={() => {
              onOpenGroupModal();
              onCloseMobile();
            }}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#FED7AA] bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#C2410C] font-semibold text-xs py-2 px-3 transition-colors"
          >
            <Users className="w-3.5 h-3.5 text-[#FC8019]" />
            Group Order Link
          </button>
        )}
      </div>

      {/* Scrollable Orders & Memory */}
      <div className="flex-1 overflow-y-auto p-3">
        <OrderHistory
          orders={orders}
          history={history}
          currentCity={profile.city}
          selectedOrderId={selectedOrderId}
          onSelectOrder={(id) => {
            onSelectOrder(id);
            onCloseMobile();
          }}
          onReorder={(prompt) => {
            onReorder(prompt);
            onCloseMobile();
          }}
        />
      </div>

      {/* Footer: Profile & MCP Connect */}
      <div className="p-3 border-t border-slate-200 bg-slate-50/70 space-y-2">
        <button
          type="button"
          onClick={() => {
            onOpenMcpModal();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white hover:border-[#FC8019] hover:bg-[#FFF7ED] px-3 py-2 text-xs font-semibold text-slate-800 transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <PlugZap className="w-3.5 h-3.5 text-[#FC8019]" />
            MCP Token & Setup
          </span>
          <span className="font-mono text-[10px] text-slate-400">/mcp</span>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate">
                {profile.name || profile.email}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                <MapPin className="w-3 h-3 text-[#FC8019] shrink-0" />
                <span className="truncate">{profile.city}</span>
                <span>•</span>
                <FssaiBadge
                  dietType={profile.diet}
                  isJain={profile.diet === 'jain'}
                  showLabel
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onOpenProfile();
                onCloseMobile();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 hover:bg-slate-50 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors"
            >
              <Settings2 className="w-3 h-3" />
              Edit Guardrails
            </button>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 p-1.5 text-slate-500 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      {!collapsed && (
        <aside className="hidden lg:block w-[250px] shrink-0 h-full">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-[270px] max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}

