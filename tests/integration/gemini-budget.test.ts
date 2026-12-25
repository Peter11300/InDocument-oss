import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  reserveGeminiBudget,
  recordGeminiTokens,
  reserveRetryBudget,
  getGeminiQuotaSnapshot,
  GeminiBudgetExceededError,
  _clearUpstreamCooldownForTesting,
} from '@/lib/gemini-budget';
import { _clearRateLimitForTesting } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';

const BUDGET_ENV_KEYS = [
  'GEMINI_BUDGET_ENABLED',
  'GEMINI_GLOBAL_RPM_LIMIT',
  'GEMINI_GLOBAL_DAILY_LIMIT',
  'GEMINI_GLOBAL_MONTHLY_LIMIT',
  'OCR_DAILY_LIMIT_PER_USER',
] as const;

describe('gemini-budget (PostgreSQL 實機原子預扣測試)', () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    _clearRateLimitForTesting();
    _clearUpstreamCooldownForTesting();
    await prisma.apiBudgetCounter.deleteMany({});
    for (const k of BUDGET_ENV_KEYS) savedEnv[k] = process.env[k];
    process.env.GEMINI_BUDGET_ENABLED = 'true';
    process.env.GEMINI_GLOBAL_RPM_LIMIT = '50';
    process.env.GEMINI_GLOBAL_DAILY_LIMIT = '10';
    process.env.GEMINI_GLOBAL_MONTHLY_LIMIT = '100';
    process.env.OCR_DAILY_LIMIT_PER_USER = '3';
  });

  afterEach(() => {
    for (const k of BUDGET_ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it('重試只扣全站額度，不扣使用者的；全站用完回 false，不拋出', async () => {
    const used = async () => {
      const q = await getGeminiQuotaSnapshot('u_retry');
      return [q.userDailyUsed, q.globalDailyUsed];
    };
    await reserveGeminiBudget({ userId: 'u_retry' });
    expect(await reserveRetryBudget()).toBe(true);
    expect(await used()).toEqual([1, 2]);
    process.env.GEMINI_GLOBAL_DAILY_LIMIT = '2';
    expect(await reserveRetryBudget()).toBe(false);
    expect(await used()).toEqual([1, 2]);
  });

  it('並發 10 筆同時預扣單戶上限 3：保證精準只放行 3 筆，絕不超發', async () => {
    const fixedNow = new Date('2026-12-18T06:00:00Z');
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => reserveGeminiBudget({ userId: 'u_burst', now: fixedNow })),
    );

    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const blockedCount = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof GeminiBudgetExceededError,
    ).length;

    expect(okCount).toBe(3);
    expect(blockedCount).toBe(7);

    const snap = await getGeminiQuotaSnapshot('u_burst', fixedNow);
    expect(snap.userDailyUsed).toBe(3);
    expect(snap.globalDailyUsed).toBe(3);
    expect(snap.globalMonthlyUsed).toBe(3);
    expect(snap.exceeded).toBe(true);
    expect(snap.exceededScope).toBe('user_day');
  });

  it('跨多帳號觸及全站每日上限：阻止新帳號繼續呼叫並記錄實際 tokens', async () => {
    process.env.GEMINI_GLOBAL_DAILY_LIMIT = '4';
    process.env.OCR_DAILY_LIMIT_PER_USER = '3';
    const fixedNow = new Date('2026-12-18T06:00:00Z');

    await reserveGeminiBudget({ userId: 'u_a', now: fixedNow });
    await reserveGeminiBudget({ userId: 'u_a', now: fixedNow });
    await reserveGeminiBudget({ userId: 'u_b', now: fixedNow });
    await reserveGeminiBudget({ userId: 'u_b', now: fixedNow });

    await recordGeminiTokens({ userId: 'u_a', tokensIn: 1200, tokensOut: 300, now: fixedNow });

    // 第 5 次即使是全新帳號 u_c 也必須被全站每日上限擋下
    await expect(reserveGeminiBudget({ userId: 'u_c', now: fixedNow })).rejects.toMatchObject({
      scope: 'global_day',
    });

    const snap = await getGeminiQuotaSnapshot('u_c', fixedNow);
    expect(snap.globalDailyUsed).toBe(4);
    expect(snap.exceeded).toBe(true);
    expect(snap.exceededScope).toBe('global_day');

    const row = await prisma.apiBudgetCounter.findUnique({
      where: { key: 'gemini:global:day:2026-12-18' },
    });
    expect(row?.tokensIn).toBe(1200);
    expect(row?.tokensOut).toBe(300);
  });
});
