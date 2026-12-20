/** 辨識輸出是外部資料：任何輸入都不可讓建單失敗，金額要能重算回來。 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { normalizeOcrDate } from '../../extract/ocr-date';
import { draftAmounts } from '../../po/draft-amounts';
import { computePurchaseOrderTotals } from '../../po/totals';
import { isRealIsoDate } from '../../schemas/common';

describe('normalizeOcrDate', () => {
  it('任何字串：回 null 或真實存在的 ISO 日期', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.stringMatching(/^\d{2,4}[-/.]\d{1,2}[-/.]\d{1,2}$/)), (s) => {
        const r = normalizeOcrDate(s);
        expect(r === null || isRealIsoDate(r)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
  it('民國與西元、有無補零、三種分隔符號都對到同一天', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2001, max: 2060 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }), fc.constantFrom('-', '/', '.'), (y, m, d, s) => {
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        expect(normalizeOcrDate(iso)).toBe(iso);
        expect(normalizeOcrDate([y, m, d].join(s))).toBe(iso);
        expect(normalizeOcrDate([y - 1911, m, d].join(s))).toBe(iso);
        expect(normalizeOcrDate(`${iso}T00:00:00Z`)).toBe(iso);
        expect(normalizeOcrDate(`${y}年${m}月${d}日`)).toBe(iso);
        expect(normalizeOcrDate(`${y - 1911}年${m}月${d}日`)).toBe(iso);
        expect(normalizeOcrDate(iso.replaceAll('-', ''))).toBe(iso);
      }),
    );
  });
});

describe('draftAmounts', () => {
  const wild = fc.oneof(fc.double({ noNaN: true }), fc.integer({ min: -1000, max: 100_000 }), fc.constant(null), fc.constant(undefined));
  const result = fc.record({
    items: fc.array(fc.record({ itemName: fc.string(), quantity: wild, unitPrice: wild, unit: fc.constantFrom('kg', null) }), { maxLength: 8 }),
    total: wild, taxAmount: wild, confidence: fc.constant(1),
  });
  it('任何輸入：總額 ≥ 0、可由品項與稅別重算、符合 DB 精度', () => {
    fc.assert(
      fc.property(result, (r) => {
        const d = draftAmounts(r);
        const again = computePurchaseOrderTotals(d);
        expect([d.subtotal, d.taxAmount, d.total]).toEqual([again.subtotal, again.taxAmount, again.total]);
        expect(Number(d.total)).toBeGreaterThanOrEqual(0);
        for (const it of d.items) {
          expect(it.quantity).toMatch(/^-?\d{1,11}\.\d{3}$/);
          expect(it.unitPrice).toMatch(/^-?\d{1,12}\.\d{2}$/);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
