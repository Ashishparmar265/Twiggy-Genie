interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

const stores = new Map<string, Map<string, number[]>>();

export function checkSlidingWindowLimit(
  namespace: string,
  key: string,
  maxRequests: number,
  windowMs: number,
): RateLimitResult {
  let store = stores.get(namespace);
  if (!store) {
    store = new Map();
    stores.set(namespace, store);
  }

  const now = Date.now();
  const windowStart = now - windowMs;
  const timestamps = (store.get(key) ?? []).filter((ts) => ts > windowStart);

  if (store.size > 5000) {
    for (const [k, list] of store.entries()) {
      if (list.every((ts) => ts <= windowStart)) {
        store.delete(k);
      }
    }
  }

  const resetSeconds = Math.max(
    1,
    Math.ceil(((timestamps[0] ?? now) + windowMs - now) / 1000),
  );

  if (timestamps.length >= maxRequests) {
    store.set(key, timestamps);
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      resetSeconds,
    };
  }

  timestamps.push(now);
  store.set(key, timestamps);

  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - timestamps.length),
    resetSeconds,
  };
}
