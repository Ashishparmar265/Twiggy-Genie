'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  getToolOrDynamicToolName,
  isToolUIPart,
  type UIMessage,
} from 'ai';
import { Headphones, Mic, Send, Square } from 'lucide-react';
import type { TimeSlot, WeatherCondition } from '@twiggy/shared';
import { useHandsFreeVoice } from '@/hooks/useHandsFreeVoice';
import { useOrderStatusSSE } from '@/hooks/useOrderStatusSSE';
import type { LlmProviderName } from '@/lib/llm';
import { sanitizeMessagesForReplay } from '@/lib/mcp-parsers';
import type {
  ContextualSuggestionsPayload,
  GenieMessageMetadata,
  GroupOrderSummary,
  OrderPreviewPayload,
  OrderSummary,
  UserProfile,
} from '@/types/twiggy';
import { GuardrailBar } from './chat/GuardrailBar';
import { MessageStream } from './chat/MessageStream';
import { VoiceConversationBar } from './chat/VoiceConversationBar';
import { GroupOrderModal } from './group/GroupOrderModal';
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

const GROUP_TOOL_NAMES = new Set([
  'create_group_order',
  'get_group_order',
  'preview_group_order',
  'place_group_order',
]);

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
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(
    null,
  );

  // Weather & Time-of-Day Context State
  const [weatherOverride, setWeatherOverride] = useState<WeatherCondition | ''>(
    '',
  );
  const [timeSlotOverride, setTimeSlotOverride] = useState<TimeSlot | ''>('');
  const [suggestionsData, setSuggestionsData] =
    useState<ContextualSuggestionsPayload | null>(null);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);

  // Host Group Order State
  const [activeGroup, setActiveGroup] = useState<GroupOrderSummary | null>(
    null,
  );

  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const hydratedProfileIdRef = useRef<string | null>(null);
  const wasBusyRef = useRef(false);
  const lastSpokenMessageIdRef = useRef<string | null>(null);
  const stopChatRef = useRef<() => void>(() => {});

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

  // Fetch contextual weather + time-of-day suggestions
  const fetchSuggestions = useCallback(async () => {
    setSuggestionsLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '4' });
      if (weatherOverride) qs.set('weather_override', weatherOverride);
      if (timeSlotOverride) qs.set('time_slot_override', timeSlotOverride);
      const res = await fetch(`${apiBase}/api/suggestions?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (res.ok) {
        setSuggestionsData(
          (await res.json()) as ContextualSuggestionsPayload,
        );
      }
    } catch {
      // Non-fatal fallback
    } finally {
      setSuggestionsLoading(false);
    }
  }, [apiBase, token, weatherOverride, timeSlotOverride]);

  useEffect(() => {
    void fetchSuggestions();
  }, [fetchSuggestions, profile.city, profile.diet, profile.allergens]);

  // Load host's most recent active/placed group order
  const fetchHostGroup = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/group-orders/mine`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        group_orders?: GroupOrderSummary[];
      };
      const list = data.group_orders ?? [];
      const active =
        list.find((g) => g.status === 'OPEN' || g.status === 'LOCKED') ??
        list[0] ??
        null;
      setActiveGroup(active);
    } catch {
      // Non-fatal
    }
  }, [apiBase, token]);

  useEffect(() => {
    void fetchHostGroup();
  }, [fetchHostGroup]);

  // Subscribe to Room SSE for active group order so friends' items appear live
  const activeGroupCode = activeGroup?.share_code ?? null;
  useEffect(() => {
    if (!activeGroupCode) return;
    let es: EventSource | null = null;
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    async function connectGroupSse() {
      try {
        const ticketRes = await fetch(
          `${apiBase}/api/group-orders/${activeGroupCode}/events/ticket`,
          { method: 'POST' },
        );
        if (!ticketRes.ok || cancelled) return;
        const { ticket } = (await ticketRes.json()) as { ticket: string };
        if (cancelled) return;

        es = new EventSource(
          `${apiBase}/api/group-orders/${activeGroupCode}/stream?ticket=${encodeURIComponent(ticket)}`,
        );

        es.addEventListener('connected', (evt) => {
          try {
            const payload = JSON.parse(
              (evt as MessageEvent).data,
            ) as GroupOrderSummary;
            setActiveGroup(payload);
          } catch {
            // Ignore
          }
        });

        es.addEventListener('group.updated', (evt) => {
          try {
            const payload = JSON.parse(
              (evt as MessageEvent).data,
            ) as GroupOrderSummary;
            setActiveGroup(payload);
          } catch {
            // Ignore
          }
        });

        es.onerror = () => {
          es?.close();
          if (!cancelled) {
            reconnectTimer = setTimeout(connectGroupSse, 4000);
          }
        };
      } catch {
        if (!cancelled) {
          reconnectTimer = setTimeout(connectGroupSse, 4000);
        }
      }
    }

    void connectGroupSse();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [apiBase, activeGroupCode]);

  const sendVoiceTranscriptRef = useRef<(text: string) => Promise<void>>(
    async () => {},
  );

  const voice = useHandsFreeVoice({
    token,
    provider,
    onFinalTranscript: async (transcript) => {
      await sendVoiceTranscriptRef.current(transcript);
    },
    onInterruptStreaming: () => {
      stopChatRef.current();
    },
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
          voiceMode: voice.active,
          languageMode: voice.languageMode,
          weatherOverride: weatherOverride || undefined,
          timeSlotOverride: timeSlotOverride || undefined,
        },
      }),
    [
      token,
      provider,
      voice.active,
      voice.languageMode,
      weatherOverride,
      timeSlotOverride,
    ],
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

  stopChatRef.current = () => {
    void stop();
  };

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

  // Auto-speak Genie reply & sync host group card when an assistant turn finishes
  useEffect(() => {
    if (isBusy) {
      wasBusyRef.current = true;
      return;
    }
    if (!wasBusyRef.current) return;
    wasBusyRef.current = false;

    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.role !== 'assistant') {
      if (voice.active && voice.phase === 'waiting_reply') {
        void voice.speakReply('Sorry, I did not catch that.');
      }
      return;
    }

    // Check if any group order tool ran in this response
    const ranGroupTool = lastMsg.parts.some(
      (part) =>
        isToolUIPart(part) &&
        part.state === 'output-available' &&
        GROUP_TOOL_NAMES.has(getToolOrDynamicToolName(part)),
    );
    if (ranGroupTool) {
      void fetchHostGroup();
    }

    if (voice.active && lastSpokenMessageIdRef.current !== lastMsg.id) {
      lastSpokenMessageIdRef.current = lastMsg.id;
      const text = lastMsg.parts
        .filter(
          (p): p is { type: 'text'; text: string } =>
            p.type === 'text' && Boolean(p.text),
        )
        .map((p) => p.text)
        .join(' ');
      void voice.speakReply(
        text || 'Done! Check your screen for the updated details.',
      );
    }
  }, [isBusy, messages, voice, fetchHostGroup]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, orders]);

  // Spacebar barge-in interrupt when Genie is speaking (when not typing in a field)
  useEffect(() => {
    if (voice.phase !== 'speaking') return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      e.preventDefault();
      void voice.interruptAndListen();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [voice]);

  const ordersById = useMemo(() => {
    const map = new Map<string, OrderSummary>();
    for (const o of orders) {
      map.set(o.orderId, o);
    }
    return map;
  }, [orders]);

  const handleSendPrompt = useCallback(
    async (text: string, fromVoice = false) => {
      const trimmed = text.trim();
      if (!trimmed || isBusy) return;
      clearError();
      setInputText('');
      await sendMessage(
        { text: trimmed },
        {
          body: {
            provider,
            voiceMode: fromVoice || voice.active,
            languageMode: voice.languageMode,
            weatherOverride: weatherOverride || undefined,
            timeSlotOverride: timeSlotOverride || undefined,
          },
        },
      );
    },
    [
      isBusy,
      clearError,
      sendMessage,
      provider,
      voice.active,
      voice.languageMode,
      weatherOverride,
      timeSlotOverride,
    ],
  );

  sendVoiceTranscriptRef.current = async (transcript: string) => {
    await handleSendPrompt(transcript, true);
  };

  const handleConfirmPreview = useCallback(
    (preview: OrderPreviewPayload) => {
      const groupTarget = preview.share_code
        ? ` for group order ${preview.share_code}`
        : '';
      const acks: string[] = [];
      const flags: string[] = [];
      if (preview.requires_high_value_ack) {
        acks.push('the high-value total exceeds ₹2,000');
        flags.push('high_value_confirmed=true');
      }
      if (preview.requires_budget_ack) {
        acks.push(`the total exceeds my ₹${preview.user_budget} budget`);
        flags.push('budget_confirmed=true');
      }
      const confirmPrompt =
        acks.length > 0
          ? `Yes, I acknowledge ${acks.join(' and ')}. Please confirm and place the order${groupTarget} with confirmation_id ${preview.confirmation_id} and ${flags.join(' and ')}.`
          : `Yes, confirm and place the order${groupTarget} with confirmation_id ${preview.confirmation_id}.`;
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
        onOpenGroupModal={() => setShowGroupModal(true)}
        onLogout={() => {
          voice.stopSession();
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
          suggestionsData={suggestionsData}
          suggestionsLoading={suggestionsLoading}
          weatherOverride={weatherOverride}
          timeSlotOverride={timeSlotOverride}
          onChangeWeatherOverride={setWeatherOverride}
          onChangeTimeSlotOverride={setTimeSlotOverride}
          onSpeakMessage={(text) => {
            void voice.speakReply(text, true);
          }}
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

        {/* Chat Composer + Hands-Free Voice Conversation Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendPrompt(inputText);
          }}
          className="shrink-0 border-t border-slate-200 bg-white px-3 sm:px-6 py-3"
        >
          <VoiceConversationBar
            active={voice.active}
            phase={voice.phase}
            autoSpeak={voice.autoSpeak}
            autoLoop={voice.autoLoop}
            languageMode={voice.languageMode}
            micLevel={voice.micLevel}
            interimTranscript={voice.interimTranscript}
            lastTranscript={voice.lastTranscript}
            lastProviderUsed={voice.lastProviderUsed}
            transcriptLog={voice.transcriptLog}
            voiceError={voice.voiceError}
            onToggleAutoSpeak={() => voice.setAutoSpeak((p) => !p)}
            onToggleAutoLoop={() => voice.setAutoLoop((p) => !p)}
            onChangeLanguageMode={voice.setLanguageMode}
            onTogglePause={voice.togglePause}
            onSendNow={voice.sendCurrentUtteranceNow}
            onInterruptAndListen={() => void voice.interruptAndListen()}
            onStopSession={voice.stopSession}
            onClearError={voice.clearVoiceError}
          />

          <div className="max-w-3xl mx-auto flex items-center gap-2 rounded-2xl border border-slate-200 bg-[#FAFAFA] focus-within:border-[#FC8019] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#FC8019]/15 px-3 py-1.5 transition-all">
            <input
              type="text"
              value={inputText}
              onChange={(e) => {
                if (voice.voiceError) voice.clearVoiceError();
                setInputText(e.target.value);
              }}
              placeholder={`Ask Genie in ${profile.city} (English, Hinglish, or tap Hands-Free Voice)...`}
              className="flex-1 bg-transparent py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none min-w-0"
            />

            <button
              type="button"
              onClick={() => {
                if (voice.active) {
                  voice.stopSession();
                } else {
                  void voice.startSession();
                }
              }}
              disabled={!voice.supported}
              title={
                !voice.supported
                  ? 'Microphone recording requires a modern browser'
                  : voice.active
                    ? 'Stop hands-free voice conversation'
                    : 'Start hands-free voice ordering (English & Hinglish)'
              }
              aria-label="Hands-free voice ordering"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-colors shrink-0 ${
                voice.active
                  ? 'bg-rose-100 text-[#DC2626] border border-rose-200 animate-pulse'
                  : voice.supported
                    ? 'text-[#C2410C] bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FFEDD5]'
                    : 'text-slate-300 cursor-not-allowed'
              }`}
            >
              {voice.active ? (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Live</span>
                </>
              ) : (
                <>
                  <Headphones className="w-3.5 h-3.5 text-[#FC8019]" />
                  <span className="hidden sm:inline">Voice</span>
                </>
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
        </form>
      </main>

      {/* Zone 3: Right Sticky Panel */}
      <RightPanel
        cart={cart}
        orders={orders}
        activeGroup={activeGroup}
        apiBase={apiBase}
        token={token}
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
        onGroupUpdated={(g) => setActiveGroup(g)}
        onOpenGroupModal={() => setShowGroupModal(true)}
        onGroupOrderPlaced={() => {
          void hydrateState();
          void fetchHostGroup();
        }}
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

      {showGroupModal && (
        <GroupOrderModal
          apiBase={apiBase}
          token={token}
          city={profile.city}
          onClose={() => setShowGroupModal(false)}
          onCreated={(created) => {
            setActiveGroup(created);
          }}
        />
      )}
    </div>
  );
}
