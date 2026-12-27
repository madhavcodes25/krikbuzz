import { describe, expect, it } from 'vitest';
import { moderateChatMessage } from '../services/aiService.js';
import { SlidingWindowRateLimiter } from '../services/rateLimit.js';

describe('chat rate limiter and moderation', () => {
  it('allows 5 messages per 10s window and rejects the 6th until window slides', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;

    for (let i = 0; i < 5; i++) {
      expect(limiter.check('user-1', t0 + i * 100).allowed).toBe(true);
    }

    const blocked = limiter.check('user-1', t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);

    // Different user has independent quota
    expect(limiter.check('user-2', t0 + 1000).allowed).toBe(true);

    // After 10s window expires, user-1 can send again
    expect(limiter.check('user-1', t0 + 10_001).allowed).toBe(true);
  });

  it('flags abusive chat messages and allows clean cricket banter', async () => {
    const clean = await moderateChatMessage('What a yorker by Bumrah!');
    expect(clean.flagged).toBe(false);

    const toxic = await moderateChatMessage('You are a fucking idiot');
    expect(toxic.flagged).toBe(true);
  });
});
