import { describe, it, expect } from 'vitest';
import {
  calculateDueDate,
  calculateAgingBucket,
  calculatePaymentStatus,
} from '../payable';

const d = (s: string) => new Date(s + 'T00:00:00');

describe('calculateDueDate', () => {
  describe('CASH', () => {
    it('回 orderDate 當天', () => {
      expect(calculateDueDate(d('2026-04-15'), 'CASH', 0)).toEqual(d('2026-04-15'));
    });
  });

  describe('NET_DAYS', () => {
    it('orderDate + N 天', () => {
      expect(calculateDueDate(d('2026-04-15'), 'NET_DAYS', 30)).toEqual(d('2026-05-15'));
    });
    it('跨月跨年', () => {
      expect(calculateDueDate(d('2026-12-15'), 'NET_DAYS', 30)).toEqual(d('2027-01-14'));
    });
  });

  describe('EOM_NET_DAYS', () => {
    it('當月最後一天 + N 天', () => {
      // 4 月最後一天是 30 號 + 30 天 = 5/30
      expect(calculateDueDate(d('2026-04-15'), 'EOM_NET_DAYS', 30)).toEqual(d('2026-05-30'));
    });

    it('2 月平年（28 天）', () => {
      // 2025 平年，2 月最後一天 28；+ 30 天 = 3/30
      expect(calculateDueDate(d('2025-02-10'), 'EOM_NET_DAYS', 30)).toEqual(d('2025-03-30'));
    });

    it('2 月閏年（29 天）', () => {
      // 2024 閏年，2 月最後一天 29；+ 30 天 = 3/30
      expect(calculateDueDate(d('2024-02-10'), 'EOM_NET_DAYS', 30)).toEqual(d('2024-03-30'));
    });

    it('12 月跨年', () => {
      // 12 月最後一天 31 + 30 = 1/30 隔年
      expect(calculateDueDate(d('2026-12-05'), 'EOM_NET_DAYS', 30)).toEqual(d('2027-01-30'));
    });

    it('term 0 天 = 月底', () => {
      expect(calculateDueDate(d('2026-04-15'), 'EOM_NET_DAYS', 0)).toEqual(d('2026-04-30'));
    });
  });

  describe('CUSTOM', () => {
    it('回 null', () => {
      expect(calculateDueDate(d('2026-04-15'), 'CUSTOM', 0)).toBeNull();
    });
  });
});

describe('calculateAgingBucket', () => {
  const today = d('2026-04-30');

  it('剛好今天到期 → NOT_DUE', () => {
    expect(calculateAgingBucket(today, today)).toBe('NOT_DUE');
  });

  it('明天到期 → NOT_DUE', () => {
    expect(calculateAgingBucket(d('2026-05-01'), today)).toBe('NOT_DUE');
  });

  it('逾期 1 天 → OVERDUE_1_30', () => {
    expect(calculateAgingBucket(d('2026-04-29'), today)).toBe('OVERDUE_1_30');
  });

  it('逾期 30 天 → OVERDUE_1_30', () => {
    expect(calculateAgingBucket(d('2026-03-31'), today)).toBe('OVERDUE_1_30');
  });

  it('逾期 31 天 → OVERDUE_31_60', () => {
    expect(calculateAgingBucket(d('2026-03-30'), today)).toBe('OVERDUE_31_60');
  });

  it('逾期 60 天 → OVERDUE_31_60', () => {
    // today 2026-04-30 - 60 = 2026-03-01
    expect(calculateAgingBucket(d('2026-03-01'), today)).toBe('OVERDUE_31_60');
  });

  it('逾期 61 天 → OVERDUE_61_90', () => {
    expect(calculateAgingBucket(d('2026-02-28'), today)).toBe('OVERDUE_61_90');
  });

  it('逾期 180 天 → OVERDUE_91_180', () => {
    expect(calculateAgingBucket(d('2025-11-01'), today)).toBe('OVERDUE_91_180');
  });

  it('逾期 181 天 → OVERDUE_180_PLUS', () => {
    expect(calculateAgingBucket(d('2025-10-31'), today)).toBe('OVERDUE_180_PLUS');
  });
});

describe('calculatePaymentStatus', () => {
  const today = d('2026-04-30');

  it('voidedAt 不為 null → VOIDED（最高優先）', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: today,
        paidAmount: '5000',
        total: '5000',
        dueDate: d('2026-03-01'),
        today,
      }),
    ).toBe('VOIDED');
  });

  it('已付清 + 已過期 → PAID（不是 OVERDUE）', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: null,
        paidAmount: '5000',
        total: '5000',
        dueDate: d('2026-03-01'),
        today,
      }),
    ).toBe('PAID');
  });

  it('部分付 + 已過期 → PARTIAL_OVERDUE', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: null,
        paidAmount: '2000',
        total: '5000',
        dueDate: d('2026-03-01'),
        today,
      }),
    ).toBe('PARTIAL_OVERDUE');
  });

  it('部分付 + 未過期 → PARTIAL', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: null,
        paidAmount: '2000',
        total: '5000',
        dueDate: d('2026-05-15'),
        today,
      }),
    ).toBe('PARTIAL');
  });

  it('未付 + 已過期 → OVERDUE', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: null,
        paidAmount: '0',
        total: '5000',
        dueDate: d('2026-03-01'),
        today,
      }),
    ).toBe('OVERDUE');
  });

  it('未付 + 未過期 → UNPAID', () => {
    expect(
      calculatePaymentStatus({
        voidedAt: null,
        paidAmount: '0',
        total: '5000',
        dueDate: d('2026-05-15'),
        today,
      }),
    ).toBe('UNPAID');
  });
});
