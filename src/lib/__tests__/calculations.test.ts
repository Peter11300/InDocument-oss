import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import {
  calculatePurchaseOrder,
  toAmountString,
  sumAmounts,
} from '../calculations';

describe('calculatePurchaseOrder', () => {
  describe('未稅單價（taxIncluded=false）', () => {
    it('單品項，整數', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '10', unitPrice: '100' }],
        taxRate: '0.05',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('1000.00');
      expect(r.taxAmount).toBe('50.00');
      expect(r.total).toBe('1050.00');
      expect(r.itemAmounts).toEqual(['1000.00']);
    });

    it('多品項合計', () => {
      const r = calculatePurchaseOrder({
        items: [
          { quantity: '50', unitPrice: '850' }, // 42500
          { quantity: '30', unitPrice: '920' }, // 27600
        ],
        taxRate: '0.05',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('70100.00');
      expect(r.taxAmount).toBe('3505.00');
      expect(r.total).toBe('73605.00');
    });

    it('免稅（taxRate=0）', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '5', unitPrice: '200' }],
        taxRate: '0',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('1000.00');
      expect(r.taxAmount).toBe('0.00');
      expect(r.total).toBe('1000.00');
    });

    it('小數數量 / 單價：四捨五入到 2 位（HALF_UP）', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '0.333', unitPrice: '100' }], // 33.30
        taxRate: '0.05',
        taxIncluded: false,
      });
      expect(r.itemAmounts[0]).toBe('33.30');
      expect(r.subtotal).toBe('33.30');
      expect(r.taxAmount).toBe('1.67'); // 33.30 * 0.05 = 1.665 → 1.67
      expect(r.total).toBe('34.97');
    });

    it('Decimal 精度：避免 0.1 + 0.2 浮點誤差', () => {
      const r = calculatePurchaseOrder({
        items: [
          { quantity: '1', unitPrice: '0.10' },
          { quantity: '1', unitPrice: '0.20' },
        ],
        taxRate: '0',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('0.30'); // 不是 0.30000000000000004
    });
  });

  describe('含稅單價（taxIncluded=true）→ 反推未稅', () => {
    it('1050 含稅 → 未稅 1000', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '1', unitPrice: '1050' }],
        taxRate: '0.05',
        taxIncluded: true,
      });
      expect(r.subtotal).toBe('1000.00');
      expect(r.taxAmount).toBe('50.00');
      expect(r.total).toBe('1050.00');
    });

    it('多筆含稅合計反推', () => {
      // 1050 + 525 = 1575（含稅），未稅應為 1500
      const r = calculatePurchaseOrder({
        items: [
          { quantity: '1', unitPrice: '1050' },
          { quantity: '1', unitPrice: '525' },
        ],
        taxRate: '0.05',
        taxIncluded: true,
      });
      expect(r.subtotal).toBe('1500.00');
      expect(r.taxAmount).toBe('75.00');
      expect(r.total).toBe('1575.00');
    });
  });

  describe('輸入型別容錯', () => {
    it('quantity / unitPrice 接受 number', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: 2, unitPrice: 100 }],
        taxRate: 0.05,
        taxIncluded: false,
      });
      expect(r.total).toBe('210.00');
    });

    it('quantity / unitPrice 接受 Decimal', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: new Decimal('3'), unitPrice: new Decimal('99.99') }],
        taxRate: '0',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('299.97');
    });

    it('taxRate 預設 0', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '1', unitPrice: '100' }],
      });
      expect(r.taxAmount).toBe('0.00');
    });

    it('taxIncluded 預設 false', () => {
      const r = calculatePurchaseOrder({
        items: [{ quantity: '1', unitPrice: '1050' }],
        taxRate: '0.05',
      });
      // 視為未稅 1050 + 5% = 1102.50
      expect(r.total).toBe('1102.50');
    });

    it('空 items 陣列', () => {
      const r = calculatePurchaseOrder({
        items: [],
        taxRate: '0.05',
        taxIncluded: false,
      });
      expect(r.subtotal).toBe('0.00');
      expect(r.total).toBe('0.00');
      expect(r.itemAmounts).toEqual([]);
    });
  });
});

describe('toAmountString', () => {
  it('字串 → 兩位小數字串', () => {
    expect(toAmountString('100')).toBe('100.00');
    expect(toAmountString('1234.5')).toBe('1234.50');
  });
  it('number → 字串', () => {
    expect(toAmountString(99)).toBe('99.00');
  });
  it('Decimal → 字串', () => {
    expect(toAmountString(new Decimal('3.14'))).toBe('3.14');
  });
  it('四捨五入到 2 位', () => {
    expect(toAmountString('1.236')).toBe('1.24');
    expect(toAmountString('1.234')).toBe('1.23');
  });
});

describe('sumAmounts', () => {
  it('空陣列 → 0.00', () => {
    expect(sumAmounts([])).toBe('0.00');
  });
  it('多筆 Decimal 加總（無浮點誤差）', () => {
    expect(sumAmounts(['0.10', '0.20', '0.30'])).toBe('0.60');
  });
  it('混合型別', () => {
    expect(sumAmounts(['100', 50, new Decimal('25.5')])).toBe('175.50');
  });
});
