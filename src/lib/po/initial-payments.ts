import Decimal from 'decimal.js';

export interface InitialPaymentInput {
  amount: string;
}

/**
 * 初始付款累加：用 Decimal 累加避免浮點誤差。
 * 跳過金額 <= 0 的項目，回傳合計（Decimal）與被採納的索引（給 caller 知道哪些要寫入 DB）。
 */
export function sumInitialPayments<T extends InitialPaymentInput>(
  payments: readonly T[] | undefined,
): { total: Decimal; accepted: T[] } {
  if (!payments?.length) {
    return { total: new Decimal(0), accepted: [] };
  }
  let total = new Decimal(0);
  const accepted: T[] = [];
  for (const p of payments) {
    const amt = new Decimal(p.amount);
    if (amt.lte(0)) continue;
    total = total.plus(amt);
    accepted.push(p);
  }
  return { total, accepted };
}
