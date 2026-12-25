/**
 * Gemini API 免費額度防破產熔斷守門（7 層硬保護）。
 *
 * 所有對 `model.generateContent()` 的呼叫都必須在發出前經過 `reserveGeminiBudget()`：
 *   1. 緊急開關（GEMINI_BUDGET_ENABLED=false → 立即凍結全站呼叫）
 *   2. 上游 402 / 403 / 429 自動冷卻熔斷（餘額或額度用完、金鑰或專案被擋，立即停火，絕不重試）
 *   3. 全站每分鐘突發限流（GEMINI_GLOBAL_RPM_LIMIT，預設 8 次／分，低於免費方案上限）
 *   4. PostgreSQL 原子預扣（單一 transaction，呼叫前就 commit）：
 *      - 全站每月硬上限（GEMINI_GLOBAL_MONTHLY_LIMIT，預設 3000 次／月）
 *      - 全站每日硬上限（GEMINI_GLOBAL_DAILY_LIMIT，預設 200 次／日，壓在 Free Tier RPD 內）
 *      - 單一使用者每日硬上限（OCR_DAILY_LIMIT_PER_USER，預設 20 次／日）
 *   5. 即使後續 JSON 失敗、發票重複 P2002 或刪除草稿，預扣額度也不退還（杜絕無限重試漏洞）
 *   6. 正式環境 fail-closed：若預算表異常，直接拒絕對外呼叫，絕不放行
 *   7. 呼叫成功後寫入實際 prompt/output tokens，方便隨時查核真實消耗
 */

import { unsafePrisma } from '@/lib/scoped-prisma';
import { env } from '@/lib/env';
import { checkRateLimit } from '@/lib/rate-limit';
import { getTaiwanDateIso } from '@/lib/taiwan-time';

export type GeminiBudgetScope =
  | 'kill_switch'
  | 'upstream_quota'
  | 'global_rpm'
  | 'global_day'
  | 'global_month'
  | 'user_day'
  | 'storage_unavailable';

export class GeminiBudgetExceededError extends Error {
  public readonly code = 'GEMINI_BUDGET_EXCEEDED';
  constructor(
    public readonly scope: GeminiBudgetScope,
    message: string,
    public readonly limit?: number,
  ) {
    super(message);
    this.name = 'GeminiBudgetExceededError';
  }

  get isGlobal(): boolean {
    return (
      this.scope === 'kill_switch' ||
      this.scope === 'upstream_quota' ||
      this.scope === 'global_rpm' ||
      this.scope === 'global_day' ||
      this.scope === 'global_month' ||
      this.scope === 'storage_unavailable'
    );
  }
}

export interface GeminiQuotaSnapshot {
  enabled: boolean;
  userDailyUsed: number;
  userDailyLimit: number;
  userDailyRemaining: number;
  globalDailyUsed: number;
  globalDailyLimit: number;
  globalDailyRemaining: number;
  globalMonthlyUsed: number;
  globalMonthlyLimit: number;
  globalMonthlyRemaining: number;
  /** 只要任一層已達上限即為 true */
  exceeded: boolean;
  exceededScope?: GeminiBudgetScope;
}

const DEFAULT_RPM_LIMIT = 8;
const DEFAULT_USER_DAILY_LIMIT = 20;
const DEFAULT_GLOBAL_DAILY_LIMIT = 200;
const DEFAULT_GLOBAL_MONTHLY_LIMIT = 3000;

/** 上游 Google 402／403／429 觸發時的全站冷卻截止時間 (epoch ms) */
let _upstreamCooldownUntil = 0;

export function tripGeminiUpstreamCooldown(durationMs = 60_000): void {
  const until = Date.now() + Math.max(5_000, durationMs);
  if (until > _upstreamCooldownUntil) {
    _upstreamCooldownUntil = until;
  }
}

export function _clearUpstreamCooldownForTesting(): void {
  _upstreamCooldownUntil = 0;
}

function parsePositiveInt(val: unknown, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

function isBudgetEnabled(val: unknown): boolean {
  if (val === false) return false;
  if (typeof val === 'string' && val.trim().toLowerCase() === 'false') return false;
  return true;
}

export function buildBudgetKeys(now: Date = new Date(), userId?: string) {
  const dayIso = getTaiwanDateIso(now); // YYYY-MM-DD (Asia/Taipei)
  const monthIso = dayIso.slice(0, 7); // YYYY-MM
  return {
    globalDayKey: `gemini:global:day:${dayIso}`,
    globalMonthKey: `gemini:global:month:${monthIso}`,
    userDayKey: userId ? `gemini:user:day:${userId}:${dayIso}` : null,
  };
}

/** 單元測試若沒有實際 DATABASE_URL（mock Gemini SDK 情境）跳過 DB 預扣 */
function shouldSkipDbInUnitTest(): boolean {
  return process.env.NODE_ENV === 'test' && !process.env.DATABASE_URL;
}

async function atomicIncrementUnderLimit(
  tx: { $queryRaw: typeof unsafePrisma.$queryRaw },
  key: string,
  limit: number,
): Promise<boolean> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const rows = await tx.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "api_budget_counters" ("key", "count", "updatedAt")
    VALUES (${key}, 1, NOW())
    ON CONFLICT ("key") DO UPDATE
      SET "count" = "api_budget_counters"."count" + 1,
          "updatedAt" = NOW()
      WHERE "api_budget_counters"."count" < ${safeLimit}::int
    RETURNING "count"
  `;
  return rows.length > 0;
}

/**
 * 呼叫 Gemini API 前強制執行原子預算預扣。
 * 任一上限達成即拋出 `GeminiBudgetExceededError`，保證絕不發出超額請求。
 */
export async function reserveGeminiBudget(args?: {
  userId?: string;
  now?: Date;
}): Promise<void> {
  if (!isBudgetEnabled(env.GEMINI_BUDGET_ENABLED)) {
    throw new GeminiBudgetExceededError(
      'kill_switch',
      'AI 辨識服務目前暫停中（管理員已開啟保護開關）',
    );
  }

  const nowMs = Date.now();
  if (_upstreamCooldownUntil > nowMs) {
    const waitSec = Math.max(1, Math.ceil((_upstreamCooldownUntil - nowMs) / 1000));
    throw new GeminiBudgetExceededError(
      'upstream_quota',
      `Google 免費 AI 額度冷卻保護中，請 ${waitSec} 秒後再試或改手動輸入`,
    );
  }

  const rpmLimit = parsePositiveInt(env.GEMINI_GLOBAL_RPM_LIMIT, DEFAULT_RPM_LIMIT);
  const rpm = checkRateLimit('gemini:global:rpm', {
    limit: rpmLimit,
    windowMs: 60_000,
  });
  if (!rpm.allowed) {
    throw new GeminiBudgetExceededError(
      'global_rpm',
      `AI 辨識免費額度節流保護中，請 ${rpm.retryAfterSec} 秒後再試`,
      rpmLimit,
    );
  }

  if (shouldSkipDbInUnitTest()) return;

  const { globalDayKey, globalMonthKey, userDayKey } = buildBudgetKeys(
    args?.now ?? new Date(),
    args?.userId,
  );
  const globalMonthLimit = parsePositiveInt(
    env.GEMINI_GLOBAL_MONTHLY_LIMIT,
    DEFAULT_GLOBAL_MONTHLY_LIMIT,
  );
  const globalDayLimit = parsePositiveInt(
    env.GEMINI_GLOBAL_DAILY_LIMIT,
    DEFAULT_GLOBAL_DAILY_LIMIT,
  );
  const userDayLimit = parsePositiveInt(
    env.OCR_DAILY_LIMIT_PER_USER,
    DEFAULT_USER_DAILY_LIMIT,
  );

  try {
    await unsafePrisma.$transaction(async (tx) => {
      const monthOk = await atomicIncrementUnderLimit(tx, globalMonthKey, globalMonthLimit);
      if (!monthOk) {
        throw new GeminiBudgetExceededError(
          'global_month',
          '系統本月免費 AI 辨識總額度已達上限，為維持零費用已暫停辨識，您仍可手動建單',
          globalMonthLimit,
        );
      }

      const dayOk = await atomicIncrementUnderLimit(tx, globalDayKey, globalDayLimit);
      if (!dayOk) {
        throw new GeminiBudgetExceededError(
          'global_day',
          '系統今日免費 AI 辨識總額度已達上限，明日 00:00 自動恢復，您仍可手動建單',
          globalDayLimit,
        );
      }

      if (userDayKey) {
        const userOk = await atomicIncrementUnderLimit(tx, userDayKey, userDayLimit);
        if (!userOk) {
          throw new GeminiBudgetExceededError(
            'user_day',
            `已達今日辨識上限（${userDayLimit} 張／日），明日 00:00 自動重置`,
            userDayLimit,
          );
        }
      }
    });
  } catch (err) {
    if (err instanceof GeminiBudgetExceededError) throw err;
    // Fail-closed：預算資料庫異常時拒絕呼叫外部 API，絕不開後門
    throw new GeminiBudgetExceededError(
      'storage_unavailable',
      'AI 額度檢查服務暫時無法使用，已自動保護暫停呼叫',
    );
  }
}

/**
 * 重試前再扣一次全站額度：Google 照實際呼叫次數算，少扣就會超過免費上限。
 * 不扣個人額度：Google 出錯不是使用者的錯，不該把他一天的額度用掉兩倍。
 * 扣不到就回 false，由呼叫端放棄重試、走原本的備援。
 */
export async function reserveRetryBudget(): Promise<boolean> {
  try {
    await reserveGeminiBudget();
    return true;
  } catch (e) {
    if (e instanceof GeminiBudgetExceededError) return false;
    throw e;
  }
}

/** Best-effort 記錄實際消耗的 token 數（供管理者查核實際消耗） */
export async function recordGeminiTokens(args: {
  userId?: string;
  tokensIn?: number;
  tokensOut?: number;
  now?: Date;
}): Promise<void> {
  if (shouldSkipDbInUnitTest()) return;
  const inTok = Math.max(0, Math.round(args.tokensIn ?? 0));
  const outTok = Math.max(0, Math.round(args.tokensOut ?? 0));
  if (inTok === 0 && outTok === 0) return;

  const { globalDayKey, globalMonthKey, userDayKey } = buildBudgetKeys(
    args.now ?? new Date(),
    args.userId,
  );
  const keys = [globalMonthKey, globalDayKey, ...(userDayKey ? [userDayKey] : [])];

  try {
    await unsafePrisma.$executeRaw`
      UPDATE "api_budget_counters"
      SET "tokensIn" = "tokensIn" + ${inTok}::int,
          "tokensOut" = "tokensOut" + ${outTok}::int,
          "updatedAt" = NOW()
      WHERE "key" = ANY(${keys}::text[])
    `;
  } catch {
    // 統計寫入失敗不阻斷辨識結果
  }
}

/** 讀取目前使用量快照（供 UI 顯示剩餘張數與預檢） */
export async function getGeminiQuotaSnapshot(
  userId: string,
  now: Date = new Date(),
): Promise<GeminiQuotaSnapshot> {
  const enabled = isBudgetEnabled(env.GEMINI_BUDGET_ENABLED);
  const userDailyLimit = parsePositiveInt(
    env.OCR_DAILY_LIMIT_PER_USER,
    DEFAULT_USER_DAILY_LIMIT,
  );
  const globalDailyLimit = parsePositiveInt(
    env.GEMINI_GLOBAL_DAILY_LIMIT,
    DEFAULT_GLOBAL_DAILY_LIMIT,
  );
  const globalMonthlyLimit = parsePositiveInt(
    env.GEMINI_GLOBAL_MONTHLY_LIMIT,
    DEFAULT_GLOBAL_MONTHLY_LIMIT,
  );

  const { globalDayKey, globalMonthKey, userDayKey } = buildBudgetKeys(now, userId);
  const keys = [globalMonthKey, globalDayKey, ...(userDayKey ? [userDayKey] : [])];

  let countMap = new Map<string, number>();
  if (!shouldSkipDbInUnitTest()) {
    try {
      const rows = await unsafePrisma.apiBudgetCounter.findMany({
        where: { key: { in: keys } },
        select: { key: true, count: true },
      });
      countMap = new Map(rows.map((r) => [r.key, r.count]));
    } catch {
      // 查詢失敗時保守標記為不可用
      return {
        enabled,
        userDailyUsed: userDailyLimit,
        userDailyLimit,
        userDailyRemaining: 0,
        globalDailyUsed: globalDailyLimit,
        globalDailyLimit,
        globalDailyRemaining: 0,
        globalMonthlyUsed: globalMonthlyLimit,
        globalMonthlyLimit,
        globalMonthlyRemaining: 0,
        exceeded: true,
        exceededScope: 'storage_unavailable',
      };
    }
  }

  const userDailyUsed = userDayKey ? (countMap.get(userDayKey) ?? 0) : 0;
  const globalDailyUsed = countMap.get(globalDayKey) ?? 0;
  const globalMonthlyUsed = countMap.get(globalMonthKey) ?? 0;

  const userDailyRemaining = Math.max(0, userDailyLimit - userDailyUsed);
  const globalDailyRemaining = Math.max(0, globalDailyLimit - globalDailyUsed);
  const globalMonthlyRemaining = Math.max(0, globalMonthlyLimit - globalMonthlyUsed);

  let exceededScope: GeminiBudgetScope | undefined;
  if (!enabled) exceededScope = 'kill_switch';
  else if (_upstreamCooldownUntil > Date.now()) exceededScope = 'upstream_quota';
  else if (globalMonthlyRemaining <= 0) exceededScope = 'global_month';
  else if (globalDailyRemaining <= 0) exceededScope = 'global_day';
  else if (userDailyRemaining <= 0) exceededScope = 'user_day';

  return {
    enabled,
    userDailyUsed,
    userDailyLimit,
    userDailyRemaining,
    globalDailyUsed,
    globalDailyLimit,
    globalDailyRemaining,
    globalMonthlyUsed,
    globalMonthlyLimit,
    globalMonthlyRemaining,
    exceeded: exceededScope !== undefined,
    exceededScope,
  };
}
