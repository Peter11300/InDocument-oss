/**
 * 每租戶每日 OCR 辨識額度查詢（委派至 `gemini-budget.ts` 持久化原子計數器）。
 */

import { getGeminiQuotaSnapshot, type GeminiBudgetScope } from '@/lib/gemini-budget';

export interface OcrQuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  exceeded: boolean;
  exceededScope?: GeminiBudgetScope;
}

export async function checkDailyOcrQuota(
  userId: string,
  now: Date = new Date(),
): Promise<OcrQuotaStatus> {
  const snap = await getGeminiQuotaSnapshot(userId, now);
  return {
    used: snap.userDailyUsed,
    limit: snap.userDailyLimit,
    remaining: Math.min(
      snap.userDailyRemaining,
      snap.globalDailyRemaining,
      snap.globalMonthlyRemaining,
    ),
    exceeded: snap.exceeded,
    exceededScope: snap.exceededScope,
  };
}
