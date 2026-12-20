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
  taxAmount: string;  // 稅額（整數元）
  total: string;      // 含稅合計
  itemAmounts: string[]; // 各品項金額（quantity × unitPrice，含稅 / 未稅依 taxIncluded）
};

const TWO_DP = 2;
const wholeDollar = (d: Decimal) => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);

/**
 * 計算進貨單金額。
 * - 每個品項 amount = round(qty × unitPrice, 2)
 * - 稅額四捨五入到「元」，用整張合計算、不逐項進位，才會與發票一致
 *   （營業稅法第 14 條、施行細則第 32 條之 1：尾數不滿通用貨幣一元者，按四捨五入計算）
 * - 外加稅：taxAmount = round(subtotal × taxRate)，total = subtotal + taxAmount
 * - 含稅：total = sum(itemAmounts)，taxAmount = round(total ÷ (1 + taxRate) × taxRate)，subtotal = total − taxAmount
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
    // unitPrice 已含稅，反推稅額；總額不變。先乘後除，剛好 0.5 元時才不會被除不盡的尾數影響
    const grossTotal = itemAmounts.reduce((acc, x) => acc.plus(x), new Decimal(0));
    taxAmount = wholeDollar(grossTotal.times(taxRate).dividedBy(new Decimal(1).plus(taxRate)));
    subtotal = grossTotal.minus(taxAmount);
  } else {
    subtotal = itemAmounts.reduce((acc, x) => acc.plus(x), new Decimal(0));
    taxAmount = wholeDollar(subtotal.times(taxRate));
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

/** 表單輸入中的數字（空白、「1.」、注音半成品）→ 可以計算的字串；還不是數字就當 0，不可讓畫面當掉 */
export function numericInput(v: string): string {
  return /^\d+(\.\d*)?$|^\.\d+$/.test(v.trim()) ? v.trim() : '0';
}
