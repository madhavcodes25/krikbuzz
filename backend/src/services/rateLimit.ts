export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/**
 * In-memory sliding-window rate limiter keyed by user ID.
 */
export class SlidingWindowRateLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, nowMs: number = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    const history = (this.timestamps.get(key) ?? []).filter((ts) => ts > cutoff);

    if (history.length >= this.maxRequests) {
      const oldest = history[0];
      const retryAfterMs = Math.max(1, oldest + this.windowMs - nowMs);
      this.timestamps.set(key, history);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    history.push(nowMs);
    this.timestamps.set(key, history);
    return {
      allowed: true,
      remaining: this.maxRequests - history.length,
      retryAfterMs: 0,
    };
  }
}
