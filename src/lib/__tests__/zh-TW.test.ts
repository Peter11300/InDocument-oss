import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  formatTWD,
  formatDate,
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


// 正式機的時區是 UTC：沒指定時區的寫法在台灣的開發機上永遠是對的，要換掉時區才測得出來
describe.each(['UTC', 'America/New_York'])('伺服器時區是 %s 時，仍顯示台灣時間', (tz) => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('日期、時間都換算成台灣時間（含跨日、跨年）', async () => {
    process.env.TZ = tz;
    vi.resetModules();
    const { formatDate, formatTime, formatDateTime } = await import('../i18n/zh-TW');
    expect(formatDateTime('2026-12-24T10:45:00Z')).toBe('2026/12/24 18:45');
    expect(formatDateTime(new Date('2026-12-31T16:05:09Z'))).toBe('2027/1/1 00:05');
    expect(formatTime('2026-12-31T16:05:09Z', true)).toBe('00:05:09');
    expect(formatDate('2026-12-31T16:05:09Z')).toBe('2027/1/1');
    // 純日期欄位（@db.Date）讀出來是 UTC 0 點，不可以變成前一天
    expect(formatDate(new Date('2026-02-28T00:00:00Z'))).toBe('2026/2/28');
    expect(formatDateTime(null)).toBe('—');
    expect(formatTime('not-a-date')).toBe('—');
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
