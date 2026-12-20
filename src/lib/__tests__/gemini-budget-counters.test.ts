/**
 * 額度計數（會花錢的那一層）：用記憶體版的計數表模擬「原子 +1、整筆 rollback」，
 * 驗任意請求序列都不會超過上限、被擋的請求不佔任何一層的額度。真的 SQL 由 tests/integration/gemini-budget 驗。
 */
import { vi } from 'vitest';
const db = vi.hoisted(() => ({ counts: new Map<string, number>(), broken: false, tokens: [] as unknown[][] }));
vi.mock('@/lib/scoped-prisma', () => {
  const increment = (store: Map<string, number>) => async (_t: TemplateStringsArray, key: string, limit: number) => {
    const n = store.get(key) ?? 0;
    if (n >= limit) return [];
    store.set(key, n + 1);
    return [{ count: n + 1 }];
  };
  return {
    unsafePrisma: {
      $transaction: async (fn: (tx: unknown) => Promise<void>) => {
        if (db.broken) throw new Error('db down');
        const draft = new Map(db.counts);
        await fn({ $queryRaw: increment(draft) }); // 丟例外 = rollback，draft 不會寫回
        db.counts = draft;
      },
      $executeRaw: async (_t: TemplateStringsArray, ...v: unknown[]) => {
        if (db.broken) throw new Error('db down');
        db.tokens.push(v);
      },
      apiBudgetCounter: {
        findMany: async ({ where }: { where: { key: { in: string[] } } }) => {
          if (db.broken) throw new Error('db down');
          return where.key.in.filter((k) => db.counts.has(k)).map((key) => ({ key, count: db.counts.get(key)! }));
        },
      },
    },
  };
});
vi.mock('@/lib/env', () => ({ env: {} as Record<string, unknown> }));

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { env } from '@/lib/env';
import {
  _clearUpstreamCooldownForTesting, buildBudgetKeys, getGeminiQuotaSnapshot, recordGeminiTokens, reserveGeminiBudget,
  tripGeminiUpstreamCooldown, type GeminiBudgetExceededError,
} from '../gemini-budget';
import { checkDailyOcrQuota } from '../ocr-quota';
import { _clearRateLimitForTesting } from '../rate-limit';

const now = new Date('2026-12-20T04:00:00Z');
const E = env as Record<string, unknown>;
const prevUrl = process.env.DATABASE_URL;
const setLimits = (user: unknown, day: unknown, month: unknown) =>
  Object.assign(E, { OCR_DAILY_LIMIT_PER_USER: user, GEMINI_GLOBAL_DAILY_LIMIT: day, GEMINI_GLOBAL_MONTHLY_LIMIT: month });
const reserve = (userId?: string) =>
  reserveGeminiBudget({ userId, now }).then(() => 'ok', (e: GeminiBudgetExceededError) => e.scope);

beforeEach(() => {
  process.env.DATABASE_URL = 'postgresql://unit-test';
  Object.assign(db, { counts: new Map(), broken: false, tokens: [] });
  Object.assign(E, { GEMINI_BUDGET_ENABLED: true, GEMINI_GLOBAL_RPM_LIMIT: 100_000 });
  setLimits(20, 200, 3000);
  _clearRateLimitForTesting();
  _clearUpstreamCooldownForTesting();
});
afterAll(() => {
  if (prevUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevUrl;
});

describe('額度預扣', () => {
  it('任意請求序列：放行數不超過任何一層上限；全站計數 = 各使用者合計 = 放行數', async () => {
    const limit = fc.integer({ min: 1, max: 8 });
    await fc.assert(
      fc.asyncProperty(limit, limit, limit, fc.array(fc.constantFrom('a', 'b', 'c'), { maxLength: 30 }), async (u, d, m, calls) => {
        db.counts = new Map();
        setLimits(u, d, m);
        const passed: Record<string, number> = { a: 0, b: 0, c: 0 };
        for (const who of calls) {
          const total = passed.a + passed.b + passed.c;
          // 依序檢查月、日、個人，第一個滿的就是回報的原因
          const expected = total >= m ? 'global_month' : total >= d ? 'global_day' : passed[who] >= u ? 'user_day' : 'ok';
          expect(await reserve(who)).toBe(expected);
          if (expected === 'ok') passed[who] += 1;
        }
        const total = passed.a + passed.b + passed.c;
        const k = buildBudgetKeys(now, 'a');
        expect([db.counts.get(k.globalDayKey) ?? 0, db.counts.get(k.globalMonthKey) ?? 0]).toEqual([total, total]);
        expect(db.counts.get(k.userDayKey!) ?? 0).toBe(passed.a);
      }),
    );
  });

  it('資料庫異常時拒絕呼叫（fail-closed）', async () => {
    db.broken = true;
    expect(await reserve('a')).toBe('storage_unavailable');
  });

  it('上限設成空白或亂填時用預設值，不可變成無上限', async () => {
    for (const bad of ['', 'abc', 0, -5, null, undefined]) {
      db.counts = new Map();
      setLimits(bad, 1000, 5000);
      for (let i = 0; i < 20; i++) expect(await reserve('a')).toBe('ok');
      expect(await reserve('a')).toBe('user_day');
    }
  });

  it('沒有指定使用者時只算全站', async () => {
    expect(await reserve()).toBe('ok');
    expect([...db.counts.keys()].some((k) => k.includes(':user:'))).toBe(false);
  });
});

describe('額度快照', () => {
  it('快照說還有額度 ⇔ 下一次預扣真的會過', async () => {
    const limit = fc.integer({ min: 1, max: 6 });
    await fc.assert(
      fc.asyncProperty(limit, limit, limit, fc.integer({ min: 0, max: 8 }), async (u, d, m, calls) => {
        db.counts = new Map();
        setLimits(u, d, m);
        for (let i = 0; i < calls; i++) await reserve('a');
        const snap = await getGeminiQuotaSnapshot('a', now);
        const quota = await checkDailyOcrQuota('a', now);
        expect(quota).toMatchObject({ used: snap.userDailyUsed, limit: u, exceeded: snap.exceeded });
        expect(quota.remaining > 0).toBe(!snap.exceeded);
        expect(await reserve('a')).toBe(snap.exceededScope ?? 'ok');
      }),
    );
  });

  it('暫停、冷卻、資料庫異常都回報為用完', async () => {
    tripGeminiUpstreamCooldown(30_000);
    expect(await getGeminiQuotaSnapshot('a', now)).toMatchObject({ exceeded: true, exceededScope: 'upstream_quota' });
    E.GEMINI_BUDGET_ENABLED = 'false';
    expect(await getGeminiQuotaSnapshot('a', now)).toMatchObject({ enabled: false, exceededScope: 'kill_switch' });
    db.broken = true;
    expect(await checkDailyOcrQuota('a', now)).toMatchObject({ remaining: 0, exceeded: true, exceededScope: 'storage_unavailable' });
  });
});

describe('token 統計', () => {
  it('記在月、日、個人三個計數；負數與小數先整理；都是 0 就不寫', async () => {
    await recordGeminiTokens({ userId: 'a', tokensIn: 10.6, tokensOut: -3, now });
    const k = buildBudgetKeys(now, 'a');
    expect(db.tokens).toEqual([[11, 0, [k.globalMonthKey, k.globalDayKey, k.userDayKey]]]);
    await recordGeminiTokens({ userId: 'a', now });
    expect(db.tokens).toHaveLength(1);
  });
  it('寫入失敗不影響辨識結果', async () => {
    db.broken = true;
    await expect(recordGeminiTokens({ tokensIn: 5, now })).resolves.toBeUndefined();
  });
});
