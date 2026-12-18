/**
 * 應付帳款計算：到期日、帳齡、付款狀態。
 *
 * T4 採納：calculateDueDate 強制 TDD（含閏年、跨月、EOM 邊界）。
 */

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
 * 依供應商付款條件計算到期日。
 *
 * - CASH         → orderDate（當天）
 * - NET_DAYS     → orderDate + N 天
 * - EOM_NET_DAYS → orderDate 所在月最後一天 + N 天
 * - CUSTOM       → null（讓使用者手填）
 */
export function calculateDueDate(
  orderDate: Date,
  termType: PaymentTermType,
  termDays: number,
): Date | null {
  const base = stripTime(orderDate);

  switch (termType) {
    case 'CASH':
      return base;

    case 'NET_DAYS':
      return addDays(base, termDays);

    case 'EOM_NET_DAYS':
      return addDays(endOfMonth(base), termDays);

    case 'CUSTOM':
      return null;
  }
}

/**
 * 帳齡分類。
 *
 * - 未到期：dueDate >= today
 * - 1-30：1 ≤ today - dueDate ≤ 30
 * - 31-60、61-90、91-180、180+ 同理
 *
 * `today` 可注入（測試用），預設今天。
 */
export function calculateAgingBucket(dueDate: Date, today: Date = new Date()): AgingBucket {
  const due = stripTime(dueDate);
  const now = stripTime(today);
  const diffDays = Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));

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
  const today = stripTime(input.today ?? new Date());
  const due = stripTime(input.dueDate);
  const isOverdue = due.getTime() < today.getTime();

  // 0 元訂單視為「未付」（不可能 PAID — 0 元訂單在 API 也會被擋）
  if (total <= 0) return isOverdue ? 'OVERDUE' : 'UNPAID';

  if (paid >= total) return 'PAID';
  if (paid > 0 && isOverdue) return 'PARTIAL_OVERDUE';
  if (paid > 0) return 'PARTIAL';
  if (isOverdue) return 'OVERDUE';
  return 'UNPAID';
}

// ----- helpers -----

function stripTime(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function endOfMonth(d: Date): Date {
  // setDate(0) 設成上個月最後一天，先 +1 個月再 -1 天 = 當月最後一天
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}
