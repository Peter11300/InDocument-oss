/** 金額類舊 bug 的屬性測試：浮點累加、含稅反推、client／server 兩份算法、單號排序。 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Decimal from 'decimal.js';
import { calculatePurchaseOrder, sumAmounts } from '../../calculations';
import { sumInitialPayments } from '../../po/initial-payments';
import { nextOrderNumber } from '../../po/order-number';

const money = fc.integer({ min: 0, max: 99_999_999 }).map((c) => (c / 100).toFixed(2));
const qty = fc.integer({ min: 0, max: 9_999_999 }).map((q) => (q / 1000).toFixed(3));
const items = fc.array(fc.record({ quantity: qty, unitPrice: money }), { minLength: 1, maxLength: 30 });
const taxRate = fc.constantFrom('0', '0.05', '0.1', '0.0825');
const cents = (s: string) => {
  const c = new Decimal(s).times(100);
  expect(c.isInteger()).toBe(true); // 一律 2 位小數
  return BigInt(c.toFixed(0));
};

describe('進貨單金額', () => {
  it('total = subtotal + tax（整數分，不經浮點），含稅時 total = 品項合計', () => {
    fc.assert(
      fc.property(items, taxRate, fc.boolean(), (its, rate, taxIncluded) => {
        const r = calculatePurchaseOrder({ items: its, taxRate: rate, taxIncluded });
        const sum = r.itemAmounts.reduce((a, x) => a + cents(x), 0n);
        expect(cents(r.total)).toBe(cents(r.subtotal) + cents(r.taxAmount));
        expect(taxIncluded ? cents(r.total) : cents(r.subtotal)).toBe(sum);
        expect(cents(r.taxAmount) >= 0n).toBe(true);
        expect(cents(r.taxAmount) % 100n).toBe(0n); // 稅額一律到元
        // 與未進位的稅額相差不超過 0.5 元
        const exact = taxIncluded ? new Decimal(r.total).times(rate).div(new Decimal(1).plus(rate)) : new Decimal(r.subtotal).times(rate);
        expect(exact.minus(r.taxAmount).abs().lte('0.5')).toBe(true);
      }),
    );
  });

  it('品項順序不影響金額；輸入字串或 number 結果相同（確認草稿時曾轉成 number）', () => {
    fc.assert(
      fc.property(items, taxRate, fc.boolean(), (its, rate, taxIncluded) => {
        const a = calculatePurchaseOrder({ items: its, taxRate: rate, taxIncluded });
        const b = calculatePurchaseOrder({ items: [...its].reverse(), taxRate: rate, taxIncluded });
        const c = calculatePurchaseOrder({
          items: its.map((i) => ({ quantity: Number(i.quantity), unitPrice: Number(i.unitPrice) })),
          taxRate: Number(rate),
          taxIncluded,
        });
        expect([b.subtotal, b.taxAmount, b.total]).toEqual([a.subtotal, a.taxAmount, a.total]);
        expect(c).toEqual(a);
      }),
    );
  });

  it('含稅反推後再外加稅，誤差不超過 1 元', () => {
    fc.assert(
      fc.property(money, (gross) => {
        const inc = calculatePurchaseOrder({ items: [{ quantity: 1, unitPrice: gross }], taxRate: '0.05', taxIncluded: true });
        const exc = calculatePurchaseOrder({ items: [{ quantity: 1, unitPrice: inc.subtotal }], taxRate: '0.05', taxIncluded: false });
        expect(new Decimal(exc.total).minus(gross).abs().lte(1)).toBe(true);
      }),
    );
  });
});

describe('累加（舊 bug：JS 浮點 0.1 + 0.2）', () => {
  it('sumAmounts 與 sumInitialPayments 都等於整數分的加總', () => {
    fc.assert(
      fc.property(fc.array(money, { maxLength: 200 }), (xs) => {
        const exact = xs.reduce((a, x) => a + cents(x), 0n);
        expect(cents(sumAmounts(xs))).toBe(exact);
        const { total, accepted } = sumInitialPayments(xs.map((amount) => ({ amount })));
        expect(cents(total.toFixed(2))).toBe(exact);
        expect(accepted.every((p) => Number(p.amount) > 0)).toBe(true);
      }),
    );
  });
});

describe('進貨單號', () => {
  const txWith = (numbers: string[]) =>
    ({
      purchaseOrder: {
        findMany: async ({ where }: { where: { orderNumber: { startsWith: string } } }) =>
          numbers.filter((n) => n.startsWith(where.orderNumber.startsWith)).map((orderNumber) => ({ orderNumber })),
      },
    }) as never;

  it('連續取號永不重複、嚴格遞增（跨過 999 → 1000 → 1001）', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 2500 }), fc.integer({ min: 1, max: 5 }), async (existing, more) => {
        const numbers = Array.from({ length: existing }, (_, i) => `P-20261220-${String(i + 1).padStart(3, '0')}`);
        for (let i = 1; i <= more; i++) {
          const next = await nextOrderNumber(txWith(numbers), 'u', '2026-12-20');
          expect(next).toBe(`P-20261220-${String(existing + i).padStart(3, '0')}`);
          numbers.push(next);
        }
      }),
      { numRuns: 60 },
    );
  });
});
