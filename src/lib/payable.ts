/**
 * 應付帳款計算：到期日、帳齡、付款狀態。
 *
 * 到期日計算只有一份：src/lib/po/auto-due-date.ts（client／server 共用，UTC 中午基準）。
 * 「今天」一律是台灣的今天：容器跑 UTC，用伺服器本地日期的話台灣 00:00–07:59 會算成昨天。
 */

import { getTaiwanDateIso } from './taiwan-time';

export type PaymentTermType = 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM';

export type AgingBucket =
  | 'NOT_DUE'
  | 'OVERDUE_1_30'
  | 'OVERDUE_31_60'
  | 'OVERDUE_61_90'
  | 'OVERDUE_91_180'
  | 'OVERDUE_180_PLUS';

export type PaymentStatus =
  | 'VOIDED'
  | 'PAID'
  | 'PARTIAL_OVERDUE'
  | 'PARTIAL'
  | 'OVERDUE'
  | 'UNPAID';

/**
 * 帳齡分類。
 *
 * - 未到期：dueDate >= today
 * - 1-30：1 ≤ today - dueDate ≤ 30
 * - 31-60、61-90、91-180、180+ 同理
 *
 * `today` 是任一時刻（預設現在），換算成台灣日期後再比。
 */
export function calculateAgingBucket(dueDate: Date, today: Date = new Date()): AgingBucket {
  const diffDays = overdueDays(dueDate, today);

  if (diffDays <= 0) return 'NOT_DUE';
  if (diffDays <= 30) return 'OVERDUE_1_30';
  if (diffDays <= 60) return 'OVERDUE_31_60';
  if (diffDays <= 90) return 'OVERDUE_61_90';
  if (diffDays <= 180) return 'OVERDUE_91_180';
  return 'OVERDUE_180_PLUS';
}

/**
 * 付款狀態（CASE 優先順序見計畫 §2.4）。
 * VOIDED > PAID > PARTIAL_OVERDUE > PARTIAL > OVERDUE > UNPAID
 */
export function calculatePaymentStatus(input: {
  voidedAt: Date | null;
  paidAmount: string | number;
  total: string | number;
  dueDate: Date;
  today?: Date;
}): PaymentStatus {
  if (input.voidedAt) return 'VOIDED';

  const paid = Number(input.paidAmount);
  const total = Number(input.total);
  const isOverdue = overdueDays(input.dueDate, input.today ?? new Date()) > 0;

  // 0 元訂單視為「未付」（不可能 PAID — 0 元訂單在 API 也會被擋）
  if (total <= 0) return isOverdue ? 'OVERDUE' : 'UNPAID';

  if (paid >= total) return 'PAID';
  if (paid > 0 && isOverdue) return 'PARTIAL_OVERDUE';
  if (paid > 0) return 'PARTIAL';
  if (isOverdue) return 'OVERDUE';
  return 'UNPAID';
}

// ----- helpers -----

/** 台灣今天 − 到期日（天）。到期日是純日期（DB @db.Date，以 UTC 表示），取 UTC 日期部分 */
function overdueDays(dueDate: Date, now: Date): number {
  const due = Date.parse(dueDate.toISOString().slice(0, 10));
  return (Date.parse(getTaiwanDateIso(now)) - due) / 86_400_000;
}
