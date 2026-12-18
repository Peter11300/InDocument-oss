/**
 * 進貨單總額計算的 client / server 共用 wrapper。
 * 內部仍呼叫既有 calculations.ts，但提供更直觀的命名與型別。
 */

import { calculatePurchaseOrder, type ItemInput, type CalcResult } from '../calculations';

export type TotalsInput = {
  items: ItemInput[];
  taxRate: string | number;
  taxIncluded: boolean;
};

export function computePurchaseOrderTotals(input: TotalsInput): CalcResult {
  return calculatePurchaseOrder({
    items: input.items,
    taxRate: input.taxRate,
    taxIncluded: input.taxIncluded,
  });
}

export type { ItemInput, CalcResult };
