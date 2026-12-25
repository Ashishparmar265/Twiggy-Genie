'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  CartSummary,
  OrderHistorySummary,
  OrderSummary,
} from '@/types/twiggy';

interface UseOrderStatusSSEOptions {
  apiBase: string;
  token: string;
}

export function useOrderStatusSSE({ apiBase, token }: UseOrderStatusSSEOptions) {
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [history, setHistory] = useState<OrderHistorySummary | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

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
      // Ignore transient hydration error; SSE reconnect handles recovery
    }
  }, [apiBase, token]);

  useEffect(() => {
    void hydrateState();
  }, [hydrateState]);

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
        if (cancelled) return;
        if (!ticketRes.ok) {
          setSseConnected(false);
          if (ticketRes.status !== 401 && ticketRes.status !== 403) {
            reconnectTimer = setTimeout(connectSse, 3000);
          }
          return;
        }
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
            if (
              updatedOrder.status === 'DELIVERED' ||
              updatedOrder.status === 'PLACED'
            ) {
              void fetch(`${apiBase}/api/orders/history`, {
                headers: { Authorization: `Bearer ${token}` },
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((hist) => {
                  if (hist) setHistory(hist);
                })
                .catch(() => {});
            }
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

  const addToCart = useCallback(
    async (dishId: string, quantity = 1, replaceCart = false) => {
      const res = await fetch(`${apiBase}/api/cart/items`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dish_id: dishId,
          quantity,
          mode: 'add',
          replace_cart: replaceCart,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.message || 'Unable to add item to cart') as Error & {
          code?: string;
        };
        err.code = data.error;
        throw err;
      }
      setCart(data as CartSummary);
      return data as CartSummary;
    },
    [apiBase, token],
  );

  const updateCartItem = useCallback(
    async (dishId: string, quantity: number) => {
      const res = await fetch(
        `${apiBase}/api/cart/items/${encodeURIComponent(dishId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ quantity }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Unable to update cart item');
      }
      setCart(data as CartSummary);
      return data as CartSummary;
    },
    [apiBase, token],
  );

  const clearCart = useCallback(async () => {
    const res = await fetch(`${apiBase}/api/cart`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Unable to clear cart');
    }
    setCart(data as CartSummary);
    return data as CartSummary;
  }, [apiBase, token]);

  const cancelOrder = useCallback(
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

  return {
    cart,
    orders,
    history,
    sseConnected,
    hydrateState,
    addToCart,
    updateCartItem,
    clearCart,
    cancelOrder,
  };
}

