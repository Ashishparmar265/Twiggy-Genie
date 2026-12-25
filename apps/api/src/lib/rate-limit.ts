import type { NextFunction, Request, Response } from 'express';

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
}

const activeStores = new Set<Map<string, number[]>>();

export function resetAllRateLimiters(): void {
  for (const store of activeStores) {
    store.clear();
  }
}

/**
 * In-memory sliding-window rate limiter with standard X-RateLimit-* and Retry-After headers.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const hits = new Map<string, number[]>();
  activeStores.add(hits);

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const key =
      options.keyGenerator?.(req) ??
      `${options.name}:${req.ip || req.socket.remoteAddress || 'unknown'}`;

    const timestamps = (hits.get(key) ?? []).filter((ts) => ts > windowStart);

    if (hits.size > 5000) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => ts <= windowStart)) {
          hits.delete(k);
        }
      }
    }

    const resetSeconds = Math.max(
      1,
      Math.ceil(((timestamps[0] ?? now) + options.windowMs - now) / 1000),
    );

    if (timestamps.length >= options.maxRequests) {
      hits.set(key, timestamps);
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('X-RateLimit-Reset', String(resetSeconds));
      res.setHeader('Retry-After', String(resetSeconds));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests to ${options.name}. Retry after ${resetSeconds}s.`,
        retry_after_seconds: resetSeconds,
      });
      return;
    }

    timestamps.push(now);
    hits.set(key, timestamps);

    const remaining = Math.max(0, options.maxRequests - timestamps.length);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSeconds));
    next();
  };
}
