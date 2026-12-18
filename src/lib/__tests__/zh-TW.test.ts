import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  formatTWD,
  formatDate,
  formatRelativeDays,
  formatPaymentTerm,
  t,
} from '../i18n/zh-TW';

describe('formatTWD', () => {
  it('基本千分位（無小數）', () => {
    expect(formatTWD('1234567')).toMatch(/^(NT)?\$1,234,567$/);
  });
  it('exact=true 顯示小數', () => {
    expect(formatTWD('1234.5', true)).toMatch(/^(NT)?\$1,234\.50$/);
  });
  it('number 輸入', () => {
    expect(formatTWD(99)).toMatch(/^(NT)?\$99$/);
  });
  it('null/undefined/空字串 → "—"', () => {
    expect(formatTWD(null)).toBe('—');
    expect(formatTWD(undefined)).toBe('—');
    expect(formatTWD('')).toBe('—');
  });
  it('NaN → "—"', () => {
    expect(formatTWD('abc')).toBe('—');
  });
  it('0', () => {
    expect(formatTWD('0')).toMatch(/^(NT)?\$0$/);
    expect(formatTWD('0', true)).toMatch(/^(NT)?\$0\.00$/);
  });
});

describe('formatDate', () => {
  it('Date 物件', () => {
    const d = new Date('2026-05-05T12:00:00Z');
    const out = formatDate(d);
    expect(out).toMatch(/2026/);
  });
  it('字串', () => {
    const out = formatDate('2026-05-05');
    expect(out).toMatch(/2026/);
  });
  it('null/undefined → "—"', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
  });
  it('無效日期 → "—"', () => {
    expect(formatDate('not-a-date')).toBe('—');
  });
});

describe('formatRelativeDays', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-05T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('未來：N 天後', () => {
    expect(formatRelativeDays(new Date('2026-05-08T12:00:00Z'))).toBe('3 天後');
  });

  it('今天（同一日）', () => {
    // formatRelativeDays 用 local time 算 today；用 fake now 同一秒避免時區漂移
    expect(formatRelativeDays(new Date('2026-05-05T12:00:00Z'))).toBe('今天');
  });

  it('過去：逾期 N 天', () => {
    expect(formatRelativeDays(new Date('2026-05-01T12:00:00Z'))).toBe('逾期 4 天');
  });

  it('明天 → 1 天後', () => {
    expect(formatRelativeDays(new Date('2026-05-06T12:00:00Z'))).toBe('1 天後');
  });

  it('字串輸入也支援', () => {
    expect(formatRelativeDays('2026-05-10T12:00:00Z')).toBe('5 天後');
  });
});

describe('t (i18n 字串)', () => {
  it('包含 paymentStatus 完整對應', () => {
    expect(t.paymentStatus.PAID).toBe('已付清');
    expect(t.paymentStatus.OVERDUE).toBe('已逾期');
  });
  it('包含 paymentTerm 對應', () => {
    expect(t.paymentTerm.CASH).toBe('現金');
    expect(t.paymentTerm.EOM_NET_DAYS).toBe('月結 N 天');
  });
});

describe('formatPaymentTerm', () => {
  it('格式化各種付款條件且不重複「N 天」', () => {
    expect(formatPaymentTerm('CASH', 0)).toBe('現金');
    expect(formatPaymentTerm('NET_DAYS', 15)).toBe('進貨後 15 天');
    expect(formatPaymentTerm('EOM_NET_DAYS', 30)).toBe('月結 30 天');
    expect(formatPaymentTerm('CUSTOM', 0)).toBe('自訂');
    expect(formatPaymentTerm(null, null)).toBe('—');
  });
});
