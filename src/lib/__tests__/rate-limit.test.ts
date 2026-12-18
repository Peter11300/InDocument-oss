import { describe, it, expect, beforeEach } from 'vitest';
import { checkRateLimit, _clearRateLimitForTesting } from '../rate-limit';

describe('rate-limit', () => {
  beforeEach(() => {
    _clearRateLimitForTesting();
  });

  it('allows up to limit within window, then blocks with retryAfterSec', () => {
    const t0 = 1_700_000_000_000;
    const cfg = { limit: 3, windowMs: 60_000 };

    expect(checkRateLimit('u1', cfg, t0)).toMatchObject({ allowed: true, remaining: 2 });
    expect(checkRateLimit('u1', cfg, t0 + 1000)).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit('u1', cfg, t0 + 2000)).toMatchObject({ allowed: true, remaining: 0 });

    const blocked = checkRateLimit('u1', cfg, t0 + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSec).toBe(57);

    // Different key is isolated
    expect(checkRateLimit('u2', cfg, t0 + 3000)).toMatchObject({ allowed: true, remaining: 2 });

    // After window expires, resets cleanly
    expect(checkRateLimit('u1', cfg, t0 + 60_000)).toMatchObject({ allowed: true, remaining: 2 });
  });
});
