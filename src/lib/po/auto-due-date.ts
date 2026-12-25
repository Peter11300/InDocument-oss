/**
 * 依供應商付款條件 + 進貨日期，算出建議到期日。
 * Client 與 server 共用（client 用於即時預覽、server 用於沒給 dueDate 時 fallback）。
 */

import type { PaymentTermType } from '@prisma/client';

export type AutoDueDateInput = {
  orderDate: Date;
  paymentTermType: PaymentTermType | string;
  paymentTermDays: number;
};

/**
 * 規則：
 *   - CASH         → orderDate 當天
 *   - NET_DAYS N   → orderDate + N 天
 *   - EOM_NET_DAYS → orderDate 月底 + N 天
 *   - CUSTOM       → null（讓使用者手填）
 *   - 進貨日期被清空、天數大到超出日期範圍 → null（無效日期轉成字串會丟例外，整頁壞掉）
 */
export function computeAutoDueDate(input: AutoDueDateInput): Date | null {
  const due = dueDateOf(input);
  return due && !Number.isNaN(due.getTime()) ? due : null;
}

function dueDateOf(input: AutoDueDateInput): Date | null {
  const { orderDate, paymentTermType, paymentTermDays } = input;
  // 一律以 UTC 中午為基準，避免 ±時區把日期推前/推後一天
  const od = new Date(
    Date.UTC(
      orderDate.getUTCFullYear(),
      orderDate.getUTCMonth(),
      orderDate.getUTCDate(),
      12,
      0,
      0,
    ),
  );

  switch (paymentTermType) {
    case 'CASH':
      return od;
    case 'NET_DAYS': {
      const r = new Date(od);
      r.setUTCDate(r.getUTCDate() + paymentTermDays);
      return r;
    }
    case 'EOM_NET_DAYS': {
      // 當月最後一天（UTC）= 下月 0 號
      const eom = new Date(
        Date.UTC(od.getUTCFullYear(), od.getUTCMonth() + 1, 0, 12, 0, 0),
      );
      eom.setUTCDate(eom.getUTCDate() + paymentTermDays);
      return eom;
    }
    case 'CUSTOM':
      return null;
    default:
      return od;
  }
}

/** ISO date helpers — 表單用字串輸入；一律以 UTC 處理避免跨時區誤差 */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function fromIsoDate(iso: string): Date {
  // 用 UTC 中午（'T12:00:00Z'）避開 PG date 欄位被 ±時區轉成上一天 / 下一天
  return new Date(iso + 'T12:00:00Z');
}
