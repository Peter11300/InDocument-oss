/**
 * 主程式與 packages/tw-einvoice-vision 各有一份驗證規則，修一邊忘了另一邊就會漂移。
 * 這裡用隨機輸入比對兩份結果，不一致就紅。
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as app from '../validators';
import * as pkg from '../../../../packages/tw-einvoice-vision/src/validators';

const NOW = fc.date({ min: new Date('2024-01-01T00:00:00Z'), max: new Date('2032-12-31T23:59:59Z'), noInvalidDate: true });

describe('tw-einvoice-vision 與主程式的驗證規則一致', () => {
  it('發票日期', () => {
    fc.assert(
      fc.property(NOW, fc.integer({ min: -6 * 366, max: 3 }), (now, days) => {
        const day = new Date(new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10));
        expect(pkg.isReasonableInvoiceDate(day, now)).toEqual(app.isReasonableInvoiceDate(day, now));
      }),
    );
  });

  it('台灣 00:00–07:59 上傳當天的發票 → 合理（舊 bug：被當成未來日期）', () => {
    expect(pkg.isReasonableInvoiceDate(new Date('2026-12-20'), new Date('2026-12-19T17:00:00Z')).ok).toBe(true);
    expect(pkg.isReasonableInvoiceDate(new Date('2026-12-21'), new Date('2026-12-19T17:00:00Z')).reason).toBe('FUTURE_DATE');
  });

  it('統編與隨機碼', () => {
    const digits = fc.string({ unit: fc.constantFrom(...'0123456789'), minLength: 3, maxLength: 9 });
    fc.assert(
      fc.property(digits, (s) => {
        expect(pkg.isValidTaiwanTaxId(s)).toBe(app.isValidTaiwanTaxId(s));
        expect(pkg.isValidRandomCode(s)).toBe(app.isValidRandomCode(s));
      }),
      { numRuns: 500 },
    );
  });
});
