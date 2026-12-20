/**
 * 辨識結果 → 草稿的品項、稅別與總額。網頁直傳與 Drive 同步共用。
 *
 * 不變量：草稿總額 = 用存進 DB 的品項與稅別重算的總額（確認時就是這樣重算的），
 * 所以確認前後金額不會變。以前草稿存「品項合計 + 辨識到的稅額」、稅別卻一律寫「外加 5%」，
 * 含稅的二聯式發票一按確認就多 5%。
 */

import Decimal from 'decimal.js';
import type { GeminiResult } from '@/lib/extract/parse-result';
import { computePurchaseOrderTotals } from './totals';

/** 辨識值可能是 null、Infinity（JSON 的 1e999）或離譜的大數；超出 DB 欄位範圍一律當 0，留給使用者補 */
const bounded = (n: number | null | undefined, dp: number) =>
  new Decimal(n != null && Number.isFinite(n) && Math.abs(n) < 1e9 ? n : 0).toDecimalPlaces(dp);

const itemsOverflow = (amounts: string[]) => amounts.some((a) => Math.abs(Number(a)) >= 1e12);

export function draftAmounts(result: GeminiResult) {
  const total = result.total != null && Number.isFinite(result.total) ? result.total : null;
  let items = (result.items ?? []).map((it) => {
    const name = { itemName: it.itemName.trim().slice(0, 100) || '（未辨識品名）', unit: it.unit?.trim().slice(0, 20) || '式' };
    const quantity = bounded(it.quantity, 3);
    const unitPrice = bounded(it.unitPrice, 2);
    // 這一列的金額以票面為準。數量誤讀（10 讀成 1）或單價超過 2 位小數（0.125 進位成 0.13）時
    // 「數量 × 單價」會差很多：改存 1 × 金額，錢要對，數量讓使用者補
    const line = bounded(it.amount ?? (it.quantity ?? 0) * (it.unitPrice ?? 0), 2);
    return line.minus(quantity.times(unitPrice)).abs().gt(1)
      ? { ...name, quantity: '1.000', unitPrice: line.toFixed(2) }
      : { ...name, quantity: quantity.toFixed(3), unitPrice: unitPrice.toFixed(2) };
  });

  // 二聯式證明聯通常只印總計、沒有明細：補一列，否則草稿是 0 元
  if (items.length === 0 && total != null && total > 0) {
    items = [{ itemName: '發票總計（無明細）', unit: '式', quantity: '1.000', unitPrice: bounded(total, 2).toFixed(2) }];
  }

  const totalsWith = (taxRate: string, taxIncluded: boolean) => ({
    taxRate,
    taxIncluded,
    ...computePurchaseOrderTotals({ items, taxRate, taxIncluded }),
  });
  const inclusive = totalsWith(result.taxAmount === 0 ? '0' : '0.05', true);
  const exclusive = totalsWith('0.05', false);

  // 票面總額比較接近哪一種就是哪一種；沒有總額時看有沒有另列稅額
  const gap = (t: { total: string }) => Math.abs(Number(t.total) - (total ?? 0));
  const best =
    total != null
      ? gap(exclusive) < gap(inclusive) ? exclusive : inclusive
      : (result.taxAmount ?? 0) > 0 ? exclusive : inclusive;

  // 負總額（折讓多於進貨）或離譜的大數存不進 DB，照片不能因此遺失：清空品項讓使用者補
  if (Number(best.total) < 0 || itemsOverflow(best.itemAmounts) || Number(best.total) >= 1e12) return { taxRate: '0.05', taxIncluded: false, ...ZERO, items: [], matchesFace: false };

  const { itemAmounts, ...totals } = best;
  return {
    ...totals,
    items: items.map((it, i) => ({ ...it, amount: itemAmounts[i] })),
    /** 草稿總額與票面總額相差 1 元以內（票面沒有總額就無從比對，視為相符） */
    matchesFace: total == null || gap(best) <= 1,
  };
}

/** 金額對不上票面的單不可標成「高信任」：高信任可以一鍵確認入帳，使用者不會再看一次 */
export const capConfidence = (level: 'high' | 'medium' | 'low', matchesFace: boolean) =>
  level === 'high' && !matchesFace ? 'medium' : level;

const ZERO = { subtotal: '0.00', taxAmount: '0.00', total: '0.00' };
