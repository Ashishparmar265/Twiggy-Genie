'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { Mic, MicOff, Send, Square } from 'lucide-react';
import { useOrderStatusSSE } from '@/hooks/useOrderStatusSSE';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import type { LlmProviderName } from '@/lib/llm';
import { sanitizeMessagesForReplay } from '@/lib/mcp-parsers';
import type {
  GenieMessageMetadata,
  OrderPreviewPayload,
  OrderSummary,
  UserProfile,
} from '@/types/twiggy';
import { GuardrailBar } from './chat/GuardrailBar';
import { MessageStream } from './chat/MessageStream';
import { ProfileModal } from './ProfileModal';
import { RightPanel } from './RightPanel';
import { LeftSidebar } from './sidebar/LeftSidebar';
import { McpConnectModal } from './sidebar/McpConnectModal';

interface GenieWorkspaceProps {
  apiBase: string;
  token: string;
  initialProfile: UserProfile;
  onLogout: () => void;
}

const MAX_PERSISTED_MESSAGES = 40;

function chatStorageKey(profileId: string): string {
  return `twiggy_chat_history_${profileId}`;
}

export function GenieWorkspace({
  apiBase,
  token,
  initialProfile,
  onLogout,
}: GenieWorkspaceProps) {
  const [profile, setProfile] = useState<UserProfile>(initialProfile);
  const [provider, setProvider] = useState<LlmProviderName>('gemini');

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(
    null,
  );

  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const hydratedProfileIdRef = useRef<string | null>(null);

  const {
    cart,
    orders,
    history,
    sseConnected,
    hydrateState,
    addToCart,
    updateCartItem,
    clearCart,
    cancelOrder,
  } = useOrderStatusSSE({ apiBase, token });

  const voice = useVoiceInput((transcript) => {
    setInputText(transcript);
  });

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage<GenieMessageMetadata>>({
        api: '/api/chat',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: {
          provider,
        },
      }),
    [token, provider],
  );

  const {
    messages,
    sendMessage,
    status,
    error,
    setMessages,
    stop,
    regenerate,
    clearError,
  } = useChat<UIMessage<GenieMessageMetadata>>({
    id: `genie-${profile.id}`,
    transport,
  });

  const isBusy = status === 'submitted' || status === 'streaming';

  // Restore persisted chat history on mount / profile switch
  useEffect(() => {
    if (hydratedProfileIdRef.current === profile.id) return;
    hydratedProfileIdRef.current = profile.id;

    try {
      const saved = window.localStorage.getItem(chatStorageKey(profile.id));
      if (!saved) return;
      const parsed = JSON.parse(saved) as UIMessage<GenieMessageMetadata>[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        setMessages(sanitizeMessagesForReplay(parsed));
      }
    } catch {
      // Ignore corrupted localStorage entries
    }
  }, [profile.id, setMessages]);

  // Persist completed messages per user across page refreshes
  useEffect(() => {
    if (isBusy || hydratedProfileIdRef.current !== profile.id) return;
    try {
      const key = chatStorageKey(profile.id);
      const cleaned = sanitizeMessagesForReplay(
        messages.slice(-MAX_PERSISTED_MESSAGES),
      );
      if (cleaned.length === 0) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify(cleaned));
      }
    } catch {
      // Ignore quota errors
    }
  }, [messages, isBusy, profile.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, orders]);

  const ordersById = useMemo(() => {
    const map = new Map<string, OrderSummary>();
    for (const o of orders) {
      map.set(o.orderId, o);
    }
    return map;
  }, [orders]);

  const handleSendPrompt = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isBusy) return;
      if (voice.listening) voice.stopListening();
      clearError();
      setInputText('');
      await sendMessage({ text: trimmed });
    },
    [isBusy, sendMessage, voice, clearError],
  );

  const handleConfirmPreview = useCallback(
    (preview: OrderPreviewPayload) => {
      const confirmPrompt = preview.requires_high_value_ack
        ? `Yes, I acknowledge the high-value total exceeds ₹2,000. Please confirm and place the order with confirmation_id ${preview.confirmation_id} and high_value_confirmed=true.`
        : `Yes, confirm and place the order with confirmation_id ${preview.confirmation_id}.`;
      void handleSendPrompt(confirmPrompt);
    },
    [handleSendPrompt],
  );

  const handleQuickAddDish = useCallback(
    async (dishId: string, replaceCart = false) => {
      await addToCart(dishId, 1, replaceCart);
    },
    [addToCart],
  );

  const totalCartItems = useMemo(() => {
    if (!cart || cart.empty) return 0;
    return cart.items.reduce((sum, i) => sum + i.quantity, 0);
  }, [cart]);

  return (
    <div className="h-screen flex bg-[#FAFAFA] text-[#111827] overflow-hidden">
      {/* Zone 1: Left Sidebar */}
      <LeftSidebar
        profile={profile}
        orders={orders}
        history={history}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        selectedOrderId={highlightedOrderId}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onNewOrder={() => {
          window.localStorage.removeItem(chatStorageKey(profile.id));
          clearError();
          setMessages([]);
          setHighlightedOrderId(null);
        }}
        onSelectOrder={(orderId) => {
          setHighlightedOrderId(orderId);
          setMobileCartOpen(true);
        }}
        onReorder={(prompt) => {
          void handleSendPrompt(prompt);
        }}
        onOpenProfile={() => setShowProfileModal(true)}
        onOpenMcpModal={() => setShowMcpModal(true)}
        onLogout={() => {
          window.localStorage.removeItem(chatStorageKey(profile.id));
          clearError();
          setMessages([]);
          onLogout();
        }}
      />

      {/* Zone 2: Center Stage */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#FAFAFA]">
        <GuardrailBar
          profile={profile}
          provider={provider}
          cartCount={totalCartItems}
          sidebarCollapsed={sidebarCollapsed}
          onChangeProvider={setProvider}
          onEditProfile={() => setShowProfileModal(true)}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenMobileCart={() => setMobileCartOpen(true)}
        />

        <MessageStream
          messages={messages}
          profile={profile}
          cart={cart}
          history={history}
          ordersById={ordersById}
          isBusy={isBusy}
          error={error}
          messagesEndRef={messagesEndRef}
          onSendPrompt={(text) => void handleSendPrompt(text)}
          onAddDish={handleQuickAddDish}
          onViewMenu={(restId, restName) => {
            void handleSendPrompt(`Show the menu for ${restName} (${restId})`);
          }}
          onConfirmPreview={handleConfirmPreview}
          onRefreshPreview={() => {
            void handleSendPrompt(
              'Refresh my order preview for the current cart.',
            );
          }}
          onCancelOrder={cancelOrder}
          onRetry={() => {
            clearError();
            void regenerate();
          }}
          onClearError={clearError}
        />

        {/* Chat Composer with Voice Mic & Stop Streaming */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendPrompt(inputText);
          }}
          className="shrink-0 border-t border-slate-200 bg-white px-3 sm:px-6 py-3"
        >
          <div className="max-w-3xl mx-auto space-y-1.5">
            {voice.voiceError && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                {voice.voiceError}
              </div>
            )}

            <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-[#FAFAFA] focus-within:border-[#FC8019] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#FC8019]/15 px-3 py-1.5 transition-all">
              <input
                type="text"
                value={inputText}
                onChange={(e) => {
                  if (voice.voiceError) voice.clearVoiceError();
                  setInputText(e.target.value);
                }}
                placeholder={`Ask Genie for food in ${profile.city} (English or Hinglish)...`}
                className="flex-1 bg-transparent py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none min-w-0"
              />

              <button
                type="button"
                onClick={voice.toggleListening}
                disabled={!voice.supported}
                title={
                  !voice.supported
                    ? 'Voice input requires a Web Speech compatible browser'
                    : voice.listening
                      ? 'Stop voice capture'
                      : 'Speak your food order (en-IN / Hinglish)'
                }
                aria-label="Voice input"
                className={`p-2 rounded-xl transition-colors shrink-0 ${
                  voice.listening
                    ? 'bg-rose-100 text-[#DC2626] animate-pulse'
                    : voice.supported
                      ? 'text-slate-500 hover:text-[#FC8019] hover:bg-orange-50'
                      : 'text-slate-300 cursor-not-allowed'
                }`}
              >
                {voice.listening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>

              {isBusy ? (
                <button
                  type="button"
                  onClick={() => void stop()}
                  title="Stop response"
                  aria-label="Stop response"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition-all shrink-0"
                >
                  <Square className="w-3 h-3 fill-white" />
                  <span className="hidden sm:inline">Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 disabled:opacity-45 px-3.5 py-2 text-xs font-bold text-white shadow-2xs transition-all shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </main>

      {/* Zone 3: Right Sticky Panel */}
      <RightPanel
        cart={cart}
        orders={orders}
        sseConnected={sseConnected}
        isBusy={isBusy}
        highlightedOrderId={highlightedOrderId}
        mobileOpen={mobileCartOpen}
        onCloseMobile={() => setMobileCartOpen(false)}
        onUpdateQuantity={async (dishId, qty) => {
          await updateCartItem(dishId, qty);
        }}
        onClearCart={async () => {
          await clearCart();
        }}
        onPreviewCheckout={() => {
          setMobileCartOpen(false);
          void handleSendPrompt(
            'Preview my current cart and prepare order confirmation.',
          );
        }}
        onCancelOrder={cancelOrder}
      />

      {showProfileModal && (
        <ProfileModal
          profile={profile}
          apiBase={apiBase}
          token={token}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => {
            setProfile(updated);
            void hydrateState();
          }}
        />
      )}

      {showMcpModal && (
        <McpConnectModal
          apiBase={apiBase}
          token={token}
          onClose={() => setShowMcpModal(false)}
        />
      )}
    </div>
  );
}
