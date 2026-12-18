import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildBudgetKeys,
  GeminiBudgetExceededError,
  reserveGeminiBudget,
  tripGeminiUpstreamCooldown,
  _clearUpstreamCooldownForTesting,
} from '../gemini-budget';
import { _clearRateLimitForTesting } from '../rate-limit';
import { env } from '../env';

describe('gemini-budget', () => {
  beforeEach(() => {
    _clearRateLimitForTesting();
    _clearUpstreamCooldownForTesting();
    (env as Record<string, unknown>).GEMINI_BUDGET_ENABLED = true;
    (env as Record<string, unknown>).GEMINI_GLOBAL_RPM_LIMIT = 8;
  });

  it('builds Taiwan-timezone daily and monthly keys', () => {
    // 2026-12-31T16:30:00Z = 2027-01-01 00:30 Asia/Taipei
    const keys = buildBudgetKeys(new Date('2026-12-31T16:30:00Z'), 'u_123');
    expect(keys.globalDayKey).toBe('gemini:global:day:2027-01-01');
    expect(keys.globalMonthKey).toBe('gemini:global:month:2027-01');
    expect(keys.userDayKey).toBe('gemini:user:day:u_123:2027-01-01');
  });

  it('blocks immediately when kill switch is disabled', async () => {
    (env as Record<string, unknown>).GEMINI_BUDGET_ENABLED = false;
    await expect(reserveGeminiBudget({ userId: 'u1' })).rejects.toThrow(
      GeminiBudgetExceededError,
    );
    try {
      await reserveGeminiBudget({ userId: 'u1' });
    } catch (e) {
      expect(e).toBeInstanceOf(GeminiBudgetExceededError);
      expect((e as GeminiBudgetExceededError).scope).toBe('kill_switch');
      expect((e as GeminiBudgetExceededError).isGlobal).toBe(true);
    }
  });

  it('blocks immediately during upstream 429 cooldown', async () => {
    tripGeminiUpstreamCooldown(30_000);
    await expect(reserveGeminiBudget({ userId: 'u1' })).rejects.toMatchObject({
      scope: 'upstream_quota',
      isGlobal: true,
    });
  });

  it('enforces global RPM burst limit before touching DB or Gemini', async () => {
    (env as Record<string, unknown>).GEMINI_GLOBAL_RPM_LIMIT = 2;
    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      await reserveGeminiBudget({ userId: 'u1' });
      await reserveGeminiBudget({ userId: 'u2' });
      await expect(reserveGeminiBudget({ userId: 'u3' })).rejects.toThrow(
        GeminiBudgetExceededError,
      );
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });

  it('distinguishes global vs per-user budget errors', () => {
    expect(new GeminiBudgetExceededError('global_month', 'm').isGlobal).toBe(true);
    expect(new GeminiBudgetExceededError('global_day', 'd').isGlobal).toBe(true);
    expect(new GeminiBudgetExceededError('upstream_quota', 'q').isGlobal).toBe(true);
    expect(new GeminiBudgetExceededError('kill_switch', 'k').isGlobal).toBe(true);
    expect(new GeminiBudgetExceededError('user_day', 'u').isGlobal).toBe(false);
  });
});
