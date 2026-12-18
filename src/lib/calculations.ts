/**
 * 進貨單金額計算（Decimal 精度）。
 *
 * T4 採納：金額計算用對拍腳本驗證，不做嚴格 TDD（calculateDueDate 才 TDD）。
 * 但仍提供完整單元測試覆蓋以保險。
 */

import Decimal from 'decimal.js';

export type ItemInput = {
  quantity: string | number | Decimal;
  unitPrice: string | number | Decimal;
};

export type CalcInput = {
  items: ItemInput[];
  taxRate?: string | number | Decimal; // 0.05 = 5%；台灣統一 5%
  taxIncluded?: boolean;                 // true = unitPrice 已含稅
};

export type CalcResult = {
  subtotal: string;   // 未稅小計
  taxAmount: string;  // 稅額
  total: string;      // 含稅合計
  itemAmounts: string[]; // 各品項金額（quantity × unitPrice，含稅 / 未稅依 taxIncluded）
};

const TWO_DP = 2;

/**
 * 計算進貨單金額。
 * - 每個品項 amount = round(qty × unitPrice, 2)
 * - subtotal = sum(itemAmounts)（若 taxIncluded，先扣稅還原）
 * - taxAmount = round(subtotal × taxRate, 2)
 * - total = subtotal + taxAmount
 */
export function calculatePurchaseOrder(input: CalcInput): CalcResult {
  const taxRate = new Decimal(input.taxRate ?? 0);
  const taxIncluded = input.taxIncluded ?? false;

  const itemAmounts: Decimal[] = input.items.map((it) => {
    const qty = new Decimal(it.quantity);
    const price = new Decimal(it.unitPrice);
    return qty.times(price).toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);
  });

  let subtotal: Decimal;
  let taxAmount: Decimal;

  if (taxIncluded) {
    // unitPrice 已含稅，反推未稅 subtotal
    const grossTotal = itemAmounts.reduce((acc, x) => acc.plus(x), new Decimal(0));
    subtotal = grossTotal
      .dividedBy(new Decimal(1).plus(taxRate))
      .toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);
    taxAmount = grossTotal.minus(subtotal);
  } else {
    subtotal = itemAmounts.reduce((acc, x) => acc.plus(x), new Decimal(0));
    taxAmount = subtotal.times(taxRate).toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);
  }

  const total = subtotal.plus(taxAmount);

  return {
    subtotal: subtotal.toFixed(TWO_DP),
    taxAmount: taxAmount.toFixed(TWO_DP),
    total: total.toFixed(TWO_DP),
    itemAmounts: itemAmounts.map((x) => x.toFixed(TWO_DP)),
  };
}

/**
 * Decimal 轉字串（API boundary 用）。
 * 統一規約：API 回傳前一律 toFixed(2)，前端拿到都是字串。
 */
export function toAmountString(value: string | number | Decimal): string {
  return new Decimal(value).toFixed(TWO_DP);
}

/**
 * 字串相加（前端用）。
 * 規約：禁止 `+`，一律走 sumAmounts。
 */
export function sumAmounts(values: Array<string | number | Decimal>): string {
  return values
    .reduce<Decimal>((acc, v) => acc.plus(new Decimal(v)), new Decimal(0))
    .toFixed(TWO_DP);
}
