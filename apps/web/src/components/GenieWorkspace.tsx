'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  getToolOrDynamicToolName,
  isToolUIPart,
  type UIMessage,
} from 'ai';
import {
  Bot,
  LogOut,
  MapPin,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import type {
  CartSummary,
  GenieMessageMetadata,
  OrderHistorySummary,
  OrderSummary,
  UserProfile,
} from '@/types/twiggy';
import type { LlmProviderName } from '@/lib/llm';
import { OrderStepperCard } from './OrderStepperCard';
import { ProfileModal } from './ProfileModal';
import { RightPanel } from './RightPanel';
import { ToolTraceCard } from './ToolTraceCard';

interface GenieWorkspaceProps {
  apiBase: string;
  token: string;
  initialProfile: UserProfile;
  onLogout: () => void;
}

function extractPlacedOrderId(output: unknown): string | null {
  try {
    const obj = output as { content?: Array<{ text?: string }> };
    const text = obj?.content?.find((c) => typeof c.text === 'string')?.text;
    if (!text) return null;
    const parsed = JSON.parse(text) as { orderId?: string; order_id?: string };
    return parsed.orderId ?? parsed.order_id ?? null;
  } catch {
    return null;
  }
}

export function GenieWorkspace({
  apiBase,
  token,
  initialProfile,
  onLogout,
}: GenieWorkspaceProps) {
  const [profile, setProfile] = useState<UserProfile>(initialProfile);
  const [provider, setProvider] = useState<LlmProviderName>('gemini');
  const [showProfileModal, setShowProfileModal] = useState(false);

  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [history, setHistory] = useState<OrderHistorySummary | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const hydrateState = useCallback(async () => {
    try {
      const [cartRes, ordersRes, histRes] = await Promise.all([
        fetch(`${apiBase}/api/cart`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${apiBase}/api/orders`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${apiBase}/api/orders/history`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (cartRes.ok) setCart(await cartRes.json());
      if (ordersRes.ok) {
        const data = (await ordersRes.json()) as { orders: OrderSummary[] };
        setOrders(data.orders ?? []);
      }
      if (histRes.ok) setHistory(await histRes.json());
    } catch {
      // Ignore transient hydration error
    }
  }, [apiBase, token]);

  useEffect(() => {
    void hydrateState();
  }, [hydrateState]);

  // Persistent SSE subscription for real-time Right Pane + inline chat stepper cards (G3)
  useEffect(() => {
    let eventSource: EventSource | null = null;
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    async function connectSse() {
      try {
        const ticketRes = await fetch(`${apiBase}/api/events/ticket`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!ticketRes.ok || cancelled) return;
        const { ticket } = (await ticketRes.json()) as { ticket: string };
        if (cancelled) return;

        eventSource = new EventSource(
          `${apiBase}/api/events/stream?ticket=${encodeURIComponent(ticket)}`,
        );

        eventSource.addEventListener('connected', (evt) => {
          setSseConnected(true);
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as {
              cart: CartSummary;
              orders: OrderSummary[];
            };
            if (payload.cart) setCart(payload.cart);
            if (Array.isArray(payload.orders)) setOrders(payload.orders);
          } catch {
            // Ignore malformed JSON
          }
        });

        eventSource.addEventListener('cart.updated', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as CartSummary;
            setCart(payload);
          } catch {
            // Ignore
          }
        });

        eventSource.addEventListener('order.updated', (evt) => {
          try {
            const updatedOrder = JSON.parse(
              (evt as MessageEvent).data,
            ) as OrderSummary;
            setOrders((prev) => {
              const idx = prev.findIndex(
                (o) => o.orderId === updatedOrder.orderId,
              );
              if (idx === -1) return [updatedOrder, ...prev];
              const next = [...prev];
              next[idx] = updatedOrder;
              return next;
            });
          } catch {
            // Ignore
          }
        });

        eventSource.onerror = () => {
          setSseConnected(false);
          eventSource?.close();
          if (!cancelled) {
            reconnectTimer = setTimeout(connectSse, 3000);
          }
        };
      } catch {
        setSseConnected(false);
        if (!cancelled) {
          reconnectTimer = setTimeout(connectSse, 3000);
        }
      }
    }

    void connectSse();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventSource?.close();
    };
  }, [apiBase, token]);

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

  const { messages, sendMessage, status, error, setMessages } = useChat<
    UIMessage<GenieMessageMetadata>
  >({
    id: `genie-${profile.id}`,
    transport,
  });

  const isBusy = status === 'submitted' || status === 'streaming';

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

  const handleCancelOrder = useCallback(
    async (orderId: string) => {
      const res = await fetch(`${apiBase}/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: 'Cancelled from Genie UI' }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Unable to cancel order');
      }
      const updated = data as OrderSummary;
      setOrders((prev) =>
        prev.map((o) => (o.orderId === updated.orderId ? updated : o)),
      );
    },
    [apiBase, token],
  );

  async function handleSendPrompt(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    setInputText('');
    await sendMessage({ text: trimmed });
  }

  const quickPrompts = useMemo(() => {
    const prompts: string[] = [];
    if (history && history.top_dishes.length > 0 && history.top_restaurants.length > 0) {
      prompts.push(
        `Order my usual ${history.top_dishes[0].dishName} from ${history.top_restaurants[0].name}`,
      );
    }
    prompts.push(
      'Find something spicy under ₹300 that arrives in 30 minutes',
      'Show me safe restaurants matching my diet and allergens',
      'Something nice for dinner',
    );
    return prompts;
  }, [history]);

  return (
    <div className="h-screen flex flex-col bg-[#090b10] text-slate-100">
      {/* Header */}
      <header className="h-14 shrink-0 border-b border-slate-800/90 bg-slate-950/80 backdrop-blur px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white leading-none">
              Twiggy Genie
            </div>
            <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-1 truncate">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-indigo-400" />
                {profile.city}
              </span>
              <span>•</span>
              <span className="uppercase text-emerald-300 font-medium">
                {profile.diet}
              </span>
              {profile.allergens.length > 0 && (
                <>
                  <span>•</span>
                  <span className="text-rose-300">
                    No {profile.allergens.join(', ')}
                  </span>
                </>
              )}
              <span>•</span>
              <span>Budget ₹{profile.budget}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="LLM Provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as LlmProviderName)}
            className="text-xs rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
          >
            <option value="gemini">Gemini 3.5 Flash Lite</option>
            <option value="openai">GPT-4o Mini</option>
            <option value="groq">Groq Llama 3.3</option>
          </select>

          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Profile
          </button>

          <button
            type="button"
            onClick={() => {
              setMessages([]);
              onLogout();
            }}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-slate-800 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Split Pane Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_380px]">
        {/* Left Pane: Streaming Chat */}
        <main className="flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
            {messages.length === 0 && (
              <div className="max-w-2xl mx-auto mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
                <div className="flex items-center gap-2 text-emerald-300 text-xs font-medium">
                  <ShieldCheck className="w-4 h-4" />
                  MCP-Authenticated Session • Deterministic Guardrails Active
                </div>
                <h2 className="text-lg font-semibold text-white">
                  What would you like to eat in {profile.city}?
                </h2>
                <p className="text-xs text-slate-400">
                  Every tool call runs over Streamable HTTP (/mcp) with code-level checks for your diet ({profile.diet}), allergens ({profile.allergens.join(', ') || 'none'}), city boundaries, and explicit checkout confirmation.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendPrompt(prompt)}
                      className="text-xs text-left px-3 py-2 rounded-xl border border-slate-700/80 bg-slate-950/70 hover:border-indigo-500/50 hover:bg-indigo-950/30 text-slate-200 transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="max-w-3xl mx-auto w-full space-y-4">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const toolTraces = msg.metadata?.toolTraces ?? {};

                return (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isUser && (
                      <div className="w-8 h-8 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-0.5">
                        <Bot className="w-4 h-4 text-indigo-400" />
                      </div>
                    )}

                    <div
                      className={`max-w-[85%] space-y-2 ${
                        isUser
                          ? 'bg-indigo-600 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm'
                          : 'flex-1 min-w-0'
                      }`}
                    >
                      {msg.parts.map((part, idx) => {
                        if (part.type === 'text') {
                          if (!part.text) return null;
                          return (
                            <div
                              key={idx}
                              className={
                                isUser
                                  ? 'whitespace-pre-wrap'
                                  : 'rounded-2xl rounded-tl-sm border border-slate-800 bg-slate-900/75 px-4 py-3 text-sm text-slate-100 whitespace-pre-wrap leading-relaxed'
                              }
                            >
                              {part.text}
                            </div>
                          );
                        }

                        if (isToolUIPart(part)) {
                          const toolName = getToolOrDynamicToolName(part);
                          const placedId =
                            toolName === 'place_order' &&
                            part.state === 'output-available'
                              ? extractPlacedOrderId(part.output)
                              : null;
                          const liveOrder = placedId
                            ? ordersById.get(placedId)
                            : undefined;

                          return (
                            <div key={part.toolCallId || idx} className="space-y-2">
                              <ToolTraceCard
                                toolName={toolName}
                                state={part.state}
                                input={part.input}
                                output={
                                  part.state === 'output-available'
                                    ? part.output
                                    : undefined
                                }
                                errorText={
                                  part.state === 'output-error'
                                    ? part.errorText
                                    : undefined
                                }
                                traceMeta={toolTraces[part.toolCallId]}
                              />
                              {liveOrder && (
                                <OrderStepperCard
                                  order={liveOrder}
                                  onCancel={handleCancelOrder}
                                  compact
                                />
                              )}
                            </div>
                          );
                        }

                        return null;
                      })}
                    </div>

                    {isUser && (
                      <div className="w-8 h-8 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                        <UserIcon className="w-4 h-4 text-slate-300" />
                      </div>
                    )}
                  </div>
                );
              })}

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
                  {error.message || 'Chat request failed. Verify your .env LLM API key and API server.'}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendPrompt(inputText);
            }}
            className="border-t border-slate-800/90 bg-slate-950/80 p-3"
          >
            <div className="max-w-3xl mx-auto flex items-center gap-2">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={`Ask Genie to find dishes, edit your cart, or place an order in ${profile.city}...`}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={isBusy || !inputText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2.5 text-sm font-medium text-white transition-colors"
              >
                <Send className="w-4 h-4" />
                {isBusy ? 'Thinking...' : 'Send'}
              </button>
            </div>
          </form>
        </main>

        {/* Right Pane */}
        <RightPanel
          cart={cart}
          orders={orders}
          sseConnected={sseConnected}
          onCancelOrder={handleCancelOrder}
        />
      </div>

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
    </div>
  );
}
