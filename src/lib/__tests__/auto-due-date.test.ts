import { describe, it, expect } from 'vitest';
import {
  computeAutoDueDate,
  isoDate,
  fromIsoDate,
} from '../po/auto-due-date';

describe('isoDate / fromIsoDate', () => {
  it('isoDate 取 YYYY-MM-DD', () => {
    expect(isoDate(new Date('2026-05-05T12:00:00Z'))).toBe('2026-05-05');
  });

  it('fromIsoDate 用 UTC 中午（避免 ±時區推前/推後一天）', () => {
    const d = fromIsoDate('2026-05-05');
    expect(d.toISOString()).toBe('2026-05-05T12:00:00.000Z');
  });

  it('round-trip：fromIsoDate → isoDate 不變', () => {
    expect(isoDate(fromIsoDate('2026-12-31'))).toBe('2026-12-31');
    expect(isoDate(fromIsoDate('2024-02-29'))).toBe('2024-02-29');
  });
});

describe('computeAutoDueDate', () => {
  // 無效日期一轉成字串就丟例外，整個表單頁會壞掉
  it.each([
    ['CASH', '', 0],
    ['NET_DAYS', '', 30],
    ['EOM_NET_DAYS', '', 30],
    ['NET_DAYS', '2026-12-01', 912345678],
    ['EOM_NET_DAYS', '2026-12-01', 912345678],
  ])('%s：進貨日期「%s」、%i 天 → 算不出來，回 null 而不是無效日期', (paymentTermType, orderDate, paymentTermDays) => {
    expect(computeAutoDueDate({ orderDate: fromIsoDate(orderDate), paymentTermType, paymentTermDays })).toBeNull();
  });

  const od = (s: string) => fromIsoDate(s);

  describe('CASH', () => {
    it('當天 = orderDate', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'CASH',
        paymentTermDays: 0,
      });
      expect(isoDate(r!)).toBe('2026-05-05');
    });
    it('paymentTermDays 被忽略', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'CASH',
        paymentTermDays: 30,
      });
      expect(isoDate(r!)).toBe('2026-05-05');
    });
  });

  describe('NET_DAYS', () => {
    it('orderDate + N 天', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-04-15'),
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 30,
      });
      expect(isoDate(r!)).toBe('2026-05-15');
    });
    it('跨月跨年', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-12-15'),
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 30,
      });
      expect(isoDate(r!)).toBe('2027-01-14');
    });
    it('0 天 = 當天', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 0,
      });
      expect(isoDate(r!)).toBe('2026-05-05');
    });
  });

  describe('EOM_NET_DAYS', () => {
    it('當月最後一天 + N 天', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      });
      // 5 月底 = 5/31，+ 30 = 6/30
      expect(isoDate(r!)).toBe('2026-06-30');
    });
    it('2 月平年（28 天）', () => {
      const r = computeAutoDueDate({
        orderDate: od('2025-02-10'),
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      });
      // 2025 平年 2/28 + 30 = 3/30
      expect(isoDate(r!)).toBe('2025-03-30');
    });
    it('2 月閏年（29 天）', () => {
      const r = computeAutoDueDate({
        orderDate: od('2024-02-10'),
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      });
      expect(isoDate(r!)).toBe('2024-03-30');
    });
    it('12 月跨年', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-12-05'),
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      });
      expect(isoDate(r!)).toBe('2027-01-30');
    });
    it('0 天 = 當月最後一天', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-15'),
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 0,
      });
      expect(isoDate(r!)).toBe('2026-05-31');
    });
  });

  describe('CUSTOM', () => {
    it('回 null（讓使用者手填）', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'CUSTOM',
        paymentTermDays: 0,
      });
      expect(r).toBeNull();
    });
  });

  describe('未知 type', () => {
    it('fallback：回 orderDate', () => {
      const r = computeAutoDueDate({
        orderDate: od('2026-05-05'),
        paymentTermType: 'UNKNOWN_TYPE' as any,
        paymentTermDays: 0,
      });
      expect(isoDate(r!)).toBe('2026-05-05');
    });
  });
});

// 從已移除的 payable.calculateDueDate 測試搬來的邊界案例（到期日規則只剩 auto-due-date 一份）
describe('computeAutoDueDate EOM 邊界（原 payable.test）', () => {
  it.each([
    ['2026-04-15', 30, '2026-05-30'], // 4 月底 30 號
    ['2025-02-10', 30, '2025-03-30'], // 平年 2/28
    ['2024-02-10', 30, '2024-03-30'], // 閏年 2/29
    ['2026-12-05', 30, '2027-01-30'], // 跨年
    ['2026-04-15', 0, '2026-04-30'], // 0 天 = 月底
  ])('%s EOM+%i → %s', (order, days, expected) => {
    const r = computeAutoDueDate({
      orderDate: fromIsoDate(order),
      paymentTermType: 'EOM_NET_DAYS',
      paymentTermDays: days,
    });
    expect(isoDate(r!)).toBe(expected);
  });
});
