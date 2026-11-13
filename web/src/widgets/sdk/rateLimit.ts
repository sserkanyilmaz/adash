/**
 * Sliding-window limiter: at most `limit` takes in any `windowMs` span.
 * A rejected take does not consume a slot.
 */
export interface RateLimiter {
  take(): boolean;
  /** Takes left in the current window. */
  remaining(): number;
}

export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter {
  const stamps: number[] = [];
  const prune = () => {
    const cutoff = now() - windowMs;
    while (stamps.length && stamps[0] <= cutoff) stamps.shift();
  };
  return {
    take() {
      prune();
      if (stamps.length >= limit) return false;
      stamps.push(now());
      return true;
    },
    remaining() {
      prune();
      return Math.max(0, limit - stamps.length);
    },
  };
}

/**
 * One limiter shared by every live card on the page. Each card also has its own,
 * but a card that creates more live cards would get a fresh per-card budget for
 * each of them; this caps the page as a whole.
 */
let pageLimiter: RateLimiter | null = null;
export function sharedPageLimiter(limit: number, windowMs: number): RateLimiter {
  if (!pageLimiter) pageLimiter = createRateLimiter(limit, windowMs);
  return pageLimiter;
}
