'use client';

import React, { use, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Radio,
  Search,
  Sparkles,
  Store,
  Trash2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { FssaiBadge } from '@/components/chat/FssaiBadge';
import { OrderStepperCard } from '@/components/OrderStepperCard';
import type { GroupOrderSummary, OrderSummary } from '@/types/twiggy';

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000';

interface BrowseDish {
  id: string;
  name: string;
  price: number;
  diet_type: string;
  is_jain: boolean;
  spice_level: number;
  allergens: string[];
  prep_time_mins: number;
  rating: number;
}

interface BrowseRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  dishes: BrowseDish[];
}

export default function SharedGroupOrderPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = use(params);
  const shareCode = code.toUpperCase();

  const [group, setGroup] = useState<GroupOrderSummary | null>(null);
  const [liveOrder, setLiveOrder] = useState<OrderSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [participantToken, setParticipantToken] = useState<string | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);

  const [joinName, setJoinName] = useState('');
  const [joining, setJoining] = useState(false);

  const [restaurants, setRestaurants] = useState<BrowseRestaurant[]>([]);
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [menuDishes, setMenuDishes] = useState<BrowseDish[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);

  const [mutating, setMutating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [previewConfirmationId, setPreviewConfirmationId] = useState<
    string | null
  >(null);
  const [requiresHighValueAck, setRequiresHighValueAck] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);

  // Resolve stored guest or host token on mount
  useEffect(() => {
    const guestTok = window.localStorage.getItem(
      `twiggy_group_token_${shareCode}`,
    );
    const guestPid = window.localStorage.getItem(
      `twiggy_group_pid_${shareCode}`,
    );
    const hostTok = window.localStorage.getItem('twiggy_bearer_token');
    if (guestTok) {
      setParticipantToken(guestTok);
      setParticipantId(guestPid);
    } else if (hostTok) {
      setParticipantToken(hostTok);
    }
  }, [shareCode]);

  const fetchGroup = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/group-orders/${shareCode}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Group order not found.');
      }
      const g = data as GroupOrderSummary;
      setGroup(g);
      if (g.linked_order) setLiveOrder(g.linked_order);
      if (g.restaurant?.id) {
        setSelectedRestId(g.restaurant.id);
      }
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load group order.',
      );
    } finally {
      setLoading(false);
    }
  }, [shareCode]);

  useEffect(() => {
    void fetchGroup();
  }, [fetchGroup]);

  // Detect if active user token belongs to the host
  useEffect(() => {
    const hostTok = window.localStorage.getItem('twiggy_bearer_token');
    if (!hostTok || !group) return;
    fetch(`${API_BASE}/api/profile`, {
      headers: { Authorization: `Bearer ${hostTok}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { user?: { name?: string; email?: string } } | null) => {
        if (!d?.user) return;
        const hostPart = group.participants.find((p) => p.is_host);
        const userLabel =
          d.user.name?.trim() || d.user.email?.split('@')[0] || '';
        if (hostPart && userLabel && hostPart.display_name === userLabel) {
          setIsHost(true);
          if (!participantId) setParticipantId(hostPart.id);
        }
      })
      .catch(() => {});
  }, [group, participantId]);

  // Real-time Room SSE
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function connectRoom() {
      try {
        const res = await fetch(
          `${API_BASE}/api/group-orders/${shareCode}/events/ticket`,
          { method: 'POST' },
        );
        if (!res.ok || cancelled) return;
        const { ticket } = (await res.json()) as { ticket: string };
        if (cancelled) return;

        es = new EventSource(
          `${API_BASE}/api/group-orders/${shareCode}/stream?ticket=${encodeURIComponent(ticket)}`,
        );

        es.addEventListener('connected', (evt) => {
          setSseConnected(true);
          try {
            const g = JSON.parse((evt as MessageEvent).data) as GroupOrderSummary;
            setGroup(g);
            if (g.linked_order) setLiveOrder(g.linked_order);
            if (g.restaurant?.id) setSelectedRestId(g.restaurant.id);
          } catch {
            // Ignore
          }
        });

        es.addEventListener('group.updated', (evt) => {
          try {
            const g = JSON.parse((evt as MessageEvent).data) as GroupOrderSummary;
            setGroup(g);
            if (g.linked_order) setLiveOrder(g.linked_order);
            if (g.restaurant?.id) setSelectedRestId(g.restaurant.id);
          } catch {
            // Ignore
          }
        });

        es.addEventListener('order.updated', (evt) => {
          try {
            const o = JSON.parse((evt as MessageEvent).data) as OrderSummary;
            setLiveOrder(o);
          } catch {
            // Ignore
          }
        });

        es.onerror = () => {
          setSseConnected(false);
          es?.close();
          if (!cancelled) timer = setTimeout(connectRoom, 3000);
        };
      } catch {
        setSseConnected(false);
        if (!cancelled) timer = setTimeout(connectRoom, 3000);
      }
    }

    void connectRoom();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      es?.close();
    };
  }, [shareCode]);

  // Browse restaurants in the group's city
  useEffect(() => {
    if (!group) return;
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('query', searchQuery.trim());
    fetch(
      `${API_BASE}/api/group-orders/${shareCode}/restaurants?${params.toString()}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { restaurants?: BrowseRestaurant[] } | null) => {
        if (data?.restaurants) {
          setRestaurants(data.restaurants);
        }
      })
      .catch(() => {});
  }, [group, searchQuery, shareCode]);

  // Load menu when a restaurant is chosen/locked
  useEffect(() => {
    if (!selectedRestId) {
      setMenuDishes([]);
      return;
    }
    setLoadingMenu(true);
    fetch(
      `${API_BASE}/api/group-orders/${shareCode}/restaurants/${selectedRestId}/menu`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { dishes?: BrowseDish[] } | null) => {
        if (data?.dishes) setMenuDishes(data.dishes);
      })
      .catch(() => {})
      .finally(() => setLoadingMenu(false));
  }, [selectedRestId, shareCode]);

  const currentParticipant = useMemo(() => {
    if (!group || !participantId) return null;
    return group.participants.find((p) => p.id === participantId) ?? null;
  }, [group, participantId]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!joinName.trim()) return;
    setJoining(true);
    setActionError(null);
    try {
      const hostTok = window.localStorage.getItem('twiggy_bearer_token');
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/join`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(hostTok ? { Authorization: `Bearer ${hostTok}` } : {}),
          },
          body: JSON.stringify({ display_name: joinName.trim() }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Unable to join group.');
      if (data.participant_token) {
        window.localStorage.setItem(
          `twiggy_group_token_${shareCode}`,
          data.participant_token,
        );
        setParticipantToken(data.participant_token);
      } else if (hostTok) {
        setParticipantToken(hostTok);
      }
      if (data.participant_id) {
        window.localStorage.setItem(
          `twiggy_group_pid_${shareCode}`,
          data.participant_id,
        );
        setParticipantId(data.participant_id);
      }
      setIsHost(Boolean(data.is_host));
      if (data.group) setGroup(data.group as GroupOrderSummary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Join failed.');
    } finally {
      setJoining(false);
    }
  }

  async function handleAddDish(dishId: string) {
    if (!participantToken) {
      setActionError('Enter your name first to add dishes.');
      return;
    }
    setMutating(true);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/items`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${participantToken}`,
          },
          body: JSON.stringify({ dish_id: dishId, quantity: 1, mode: 'add' }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Unable to add dish.');
      setGroup(data as GroupOrderSummary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to add item.');
    } finally {
      setMutating(false);
    }
  }

  async function handleUpdateQty(itemId: string, qty: number) {
    if (!participantToken) return;
    setMutating(true);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/items/${itemId}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${participantToken}`,
          },
          body: JSON.stringify({ quantity: qty }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Unable to update item.');
      setGroup(data as GroupOrderSummary);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to update item.',
      );
    } finally {
      setMutating(false);
    }
  }

  async function handleToggleReady() {
    if (!participantToken || !currentParticipant) return;
    setMutating(true);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/ready`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${participantToken}`,
          },
          body: JSON.stringify({ is_ready: !currentParticipant.is_ready }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Unable to update status.');
      setGroup(data as GroupOrderSummary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setMutating(false);
    }
  }

  async function handleHostPreview() {
    const hostTok = window.localStorage.getItem('twiggy_bearer_token');
    if (!hostTok) return;
    setMutating(true);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/preview`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hostTok}`,
          },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Preview failed.');
      setPreviewConfirmationId(data.confirmation_id);
      setRequiresHighValueAck(Boolean(data.requires_high_value_ack));
      setHighValueChecked(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setMutating(false);
    }
  }

  async function handleHostPlace() {
    const hostTok = window.localStorage.getItem('twiggy_bearer_token');
    if (!hostTok || !previewConfirmationId) return;
    setMutating(true);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/group-orders/${shareCode}/place`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hostTok}`,
          },
          body: JSON.stringify({
            confirmation_id: previewConfirmationId,
            high_value_confirmed: requiresHighValueAck ? highValueChecked : true,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Order failed.');
      setPreviewConfirmationId(null);
      if (data.group) setGroup(data.group as GroupOrderSummary);
      if (data.order) setLiveOrder(data.order as OrderSummary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Placement failed.');
    } finally {
      setMutating(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin text-[#FC8019]" />
        <span>Loading Group Order {shareCode}...</span>
      </div>
    );
  }

  if (loadError || !group) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl border border-rose-200 bg-white p-6 text-center space-y-3 shadow-sm">
          <h1 className="text-base font-extrabold text-slate-900">
            Group Order Not Found
          </h1>
          <p className="text-xs text-rose-700">{loadError}</p>
          <a
            href="/"
            className="inline-block rounded-xl bg-[#FC8019] px-4 py-2 text-xs font-bold text-white"
          >
            Go to Twiggy Genie
          </a>
        </div>
      </div>
    );
  }

  const canAddItems =
    Boolean(participantToken) && group.status === 'OPEN';

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-slate-900 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white flex items-center justify-center shadow-xs shrink-0">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                {group.title}
              </h1>
              <span className="font-mono text-[11px] rounded-full bg-orange-50 border border-orange-200 px-2 py-0.5 font-bold text-[#C2410C]">
                {group.share_code}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
              <span>Hosted by {group.host_name}</span>
              <span>•</span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3 text-[#FC8019]" />
                {group.city}
              </span>
              {group.restaurant && (
                <>
                  <span>•</span>
                  <span className="font-semibold text-slate-700">
                    {group.restaurant.name}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              sseConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <Radio className="w-3 h-3" />
            {sseConnected ? 'Live Sync' : 'Connecting'}
          </span>

          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(window.location.href);
              setCopiedLink(true);
              setTimeout(() => setCopiedLink(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#FC8019]" />
                Share Link
              </>
            )}
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6">
        {/* Left/Main Column */}
        <div className="space-y-5 min-w-0">
          {/* Live Order Stepper once placed */}
          {liveOrder && (
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700 uppercase tracking-wider">
                <Sparkles className="w-4 h-4" />
                Group Order Placed — Tracking Live
              </div>
              <OrderStepperCard order={liveOrder} />
            </div>
          )}

          {/* Join Card if friend hasn't joined yet */}
          {!participantToken && group.status === 'OPEN' && (
            <form
              onSubmit={handleJoin}
              className="rounded-3xl border-2 border-[#FC8019]/40 bg-white p-5 shadow-sm space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Users className="w-4 h-4 text-[#FC8019]" />
                Join {group.host_name}&apos;s Group Order
              </div>
              <p className="text-xs text-slate-600">
                No account needed — enter your name so friends see what you added and your bill split.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  maxLength={50}
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder="Your name (e.g., Rohan)"
                  className="flex-1 rounded-xl border border-slate-200 bg-[#FAFAFA] px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-[#FC8019] focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={joining || !joinName.trim()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] px-5 py-2 text-xs font-bold text-white shadow-xs disabled:opacity-50"
                >
                  {joining && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Join &amp; Add Items
                </button>
              </div>
            </form>
          )}

          {actionError && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
              {actionError}
            </div>
          )}

          {/* Restaurant Picker or Locked Restaurant Menu */}
          {group.status === 'OPEN' && (
            <div className="space-y-4">
              {!group.restaurant && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-slate-900">
                      Pick a Restaurant in {group.city}
                    </h2>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search dishes or restaurants..."
                        className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-[#FC8019]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {restaurants.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedRestId(r.id)}
                        className={`text-left rounded-2xl border p-3.5 transition-all ${
                          selectedRestId === r.id
                            ? 'border-[#FC8019] bg-[#FFF7ED] shadow-xs'
                            : 'border-slate-200 bg-white hover:border-[#FDBA74]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-xs text-slate-900 truncate">
                            {r.name}
                          </div>
                          <span className="text-[11px] font-bold text-emerald-700 shrink-0">
                            ★ {r.rating.toFixed(1)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {r.cuisine} • {r.dishes.length} dishes available
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedRestId && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Store className="w-4 h-4 text-[#FC8019]" />
                      <h2 className="text-sm font-extrabold text-slate-900">
                        {group.restaurant?.name ||
                          restaurants.find((r) => r.id === selectedRestId)?.name ||
                          'Menu'}
                      </h2>
                    </div>
                    {!group.restaurant && (
                      <button
                        type="button"
                        onClick={() => setSelectedRestId(null)}
                        className="text-xs font-semibold text-slate-500 hover:text-[#FC8019]"
                      >
                        Switch Restaurant
                      </button>
                    )}
                  </div>

                  {loadingMenu ? (
                    <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                      <Loader2 className="w-4 h-4 animate-spin text-[#FC8019]" />
                      Loading menu...
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {menuDishes.map((dish) => (
                        <div
                          key={dish.id}
                          className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2.5"
                        >
                          <div className="space-y-1">
                            <div className="flex items-start gap-2">
                              <div className="mt-0.5">
                                <FssaiBadge
                                  dietType={dish.diet_type}
                                  isJain={dish.is_jain}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold text-slate-900">
                                  {dish.name}
                                </div>
                                <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Clock className="w-3 h-3 text-[#FC8019]" />
                                    {dish.prep_time_mins}m prep
                                  </span>
                                  {dish.spice_level >= 3 && (
                                    <span className="inline-flex items-center gap-0.5 text-orange-700">
                                      <Flame className="w-3 h-3" />
                                      Spicy
                                    </span>
                                  )}
                                  <span>★ {dish.rating.toFixed(1)}</span>
                                </div>
                              </div>
                            </div>
                            {dish.allergens.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {dish.allergens.map((a) => (
                                  <span
                                    key={a}
                                    className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                                  >
                                    {a.replace('_', ' ')}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                            <span className="text-sm font-extrabold text-slate-900">
                              ₹{dish.price}
                            </span>
                            <button
                              type="button"
                              disabled={!canAddItems || mutating}
                              onClick={() => void handleAddDish(dish.id)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] hover:bg-[#FC8019] hover:text-white hover:border-[#FC8019] disabled:opacity-45 px-3 py-1 text-xs font-bold text-[#C2410C] transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Live Group Cart & Split Summary */}
        <aside className="space-y-4">
          <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-4 sticky top-20">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#FC8019]" />
                <span className="text-sm font-extrabold text-slate-900">
                  Group Cart &amp; Split
                </span>
              </div>
              <span className="text-[11px] font-bold rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                {group.status}
              </span>
            </div>

            {currentParticipant && group.status === 'OPEN' && (
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleToggleReady()}
                className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition-colors ${
                  currentParticipant.is_ready
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-[#FFF7ED] border-orange-200 text-[#C2410C] hover:bg-orange-100'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {currentParticipant.is_ready
                  ? 'Marked Ready (Click to Undo)'
                  : "I'm Done Adding Items"}
              </button>
            )}

            {/* Participants & Proportional Bill Split */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Friends ({group.participants.length})
              </div>
              <div className="space-y-2">
                {group.participants.map((p) => {
                  const pItems = group.items.filter(
                    (i) => i.participant_id === p.id,
                  );
                  return (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-slate-900 truncate">
                            {p.display_name}
                            {p.is_host ? ' (Host)' : ''}
                            {p.id === participantId ? ' • You' : ''}
                          </span>
                          {p.is_ready && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                        </div>
                        <span className="font-extrabold text-slate-900 shrink-0">
                          ₹{p.share_total}
                        </span>
                      </div>

                      {pItems.length > 0 ? (
                        <div className="space-y-1.5">
                          {pItems.map((item) => {
                            const canEdit =
                              group.status === 'OPEN' &&
                              (item.participant_id === participantId || isHost);
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                              >
                                <span className="truncate">
                                  {item.quantity}x {item.name}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {canEdit && (
                                    <div className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                                      <button
                                        type="button"
                                        disabled={mutating}
                                        onClick={() =>
                                          void handleUpdateQty(
                                            item.id,
                                            item.quantity - 1,
                                          )
                                        }
                                        className="p-0.5 text-slate-500 hover:text-[#FF5200]"
                                      >
                                        {item.quantity <= 1 ? (
                                          <Trash2 className="w-3 h-3" />
                                        ) : (
                                          <Minus className="w-3 h-3" />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={mutating}
                                        onClick={() =>
                                          void handleUpdateQty(
                                            item.id,
                                            item.quantity + 1,
                                          )
                                        }
                                        className="p-0.5 text-slate-500 hover:text-emerald-600"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  )}
                                  <span className="font-semibold">
                                    ₹{item.line_total}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          {(p.share_delivery_fee > 0 || p.share_taxes > 0) && (
                            <div className="text-[10px] text-slate-400">
                              Includes ₹{p.share_delivery_fee} delivery + ₹
                              {p.share_taxes} GST split
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400">
                          No dishes added yet
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {group.items.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-1 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Group Subtotal</span>
                  <span>₹{group.subtotal}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery Fee (shared)</span>
                  <span>{group.delivery_fee > 0 ? `₹${group.delivery_fee}` : 'Free'}</span>
                </div>
                <div className="flex justify-between">
                  <span>GST</span>
                  <span>{group.taxes > 0 ? `₹${group.taxes}` : 'Included'}</span>
                </div>
                <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-1.5 border-t border-slate-100">
                  <span>Total</span>
                  <span>₹{group.total_amount}</span>
                </div>
              </div>
            )}

            {group.host_safety_warnings.length > 0 && isHost && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  {group.host_safety_warnings.length} friend item(s) differ from your personal diet/allergens.
                </span>
              </div>
            )}

            {isHost &&
              (group.status === 'OPEN' || group.status === 'LOCKED') &&
              group.items.length > 0 && (
                <div className="pt-1 space-y-2">
                  {previewConfirmationId ? (
                    <div className="rounded-2xl border border-[#FC8019] bg-[#FFF7ED] p-3 space-y-2">
                      <div className="text-xs font-bold text-slate-900">
                        Confirm Host Checkout — ₹{group.total_amount}
                      </div>
                      {requiresHighValueAck && (
                        <label className="flex items-start gap-1.5 text-[11px] text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={highValueChecked}
                            onChange={(e) =>
                              setHighValueChecked(e.target.checked)
                            }
                            className="mt-0.5"
                          />
                          <span>
                            I confirm this high-value group order exceeds ₹2,000.
                          </span>
                        </label>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={
                            mutating ||
                            (requiresHighValueAck && !highValueChecked)
                          }
                          onClick={() => void handleHostPlace()}
                          className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 py-2 text-xs font-bold text-white"
                        >
                          Confirm &amp; Place Order
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewConfirmationId(null)}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => void handleHostPreview()}
                      className="w-full rounded-xl bg-gradient-to-r from-[#FC8019] to-[#FF5200] hover:brightness-105 py-2.5 text-xs font-bold text-white shadow-xs"
                    >
                      Host Checkout (₹{group.total_amount})
                    </button>
                  )}
                </div>
              )}
          </div>
        </aside>
      </div>
    </div>
  );
}
