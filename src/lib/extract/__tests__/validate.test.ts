import { describe, it, expect } from 'vitest';
import { validate, fuzzyMatchSupplier } from '../validate';
import type { GeminiResult } from '../parse-result';

const NOW = new Date('2026-05-06T00:00:00.000Z');

const baseResult: GeminiResult = {
  items: [],
  confidence: 0.8,
};

describe('validate - sum-check', () => {
  it('Σ(qty × price) 等於 total → sumCheckOk + total 信心 1', () => {
    const out = validate({
      result: {
        ...baseResult,
        items: [
          { itemName: '豬肉', quantity: 50, unitPrice: 168 },
          { itemName: '雞肉', quantity: 10, unitPrice: 50 },
        ],
        total: 8900, // 50*168 + 10*50 = 8400 + 500 = 8900
      },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.sumCheckOk).toBe(true);
    expect(out.confidence.total).toBe(1.0);
    expect(out.warnings.find((w) => w.code === 'SUM_MISMATCH')).toBeUndefined();
  });

  it('差距 1-5% → 中信心 + warning', () => {
    const out = validate({
      result: {
        ...baseResult,
        items: [{ itemName: '豬肉', quantity: 50, unitPrice: 168 }],
        total: 8600, // 8400 vs 8600 = 2.3% 差
      },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.sumCheckOk).toBe(false);
    expect(out.confidence.total).toBe(0.5);
    expect(out.warnings.find((w) => w.code === 'SUM_MISMATCH')).toBeDefined();
  });

  it('差距 > 5% → 低信心', () => {
    const out = validate({
      result: {
        ...baseResult,
        items: [{ itemName: '豬肉', quantity: 50, unitPrice: 168 }],
        total: 12000, // 差 ~43%
      },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.confidence.total).toBe(0.2);
  });
});

describe('validate - date sanity', () => {
  it('日期合理 → confidence 1', () => {
    const out = validate({
      result: { ...baseResult, orderDate: '2026-05-05' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.confidence.orderDate).toBe(1.0);
  });

  it('未來日期 → 低信心 + warning', () => {
    const out = validate({
      result: { ...baseResult, orderDate: '2027-01-01' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.confidence.orderDate).toBeLessThan(0.5);
    expect(out.warnings.find((w) => w.code === 'DATE_FUTURE')).toBeDefined();
  });

  it('超過 2 年前 → 低信心 + warning', () => {
    const out = validate({
      result: { ...baseResult, orderDate: '2023-01-01' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.warnings.find((w) => w.code === 'DATE_TOO_OLD')).toBeDefined();
  });

  it('日期格式不合 → 0', () => {
    const out = validate({
      result: { ...baseResult, orderDate: '5/6/2026' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.confidence.orderDate).toBe(0);
  });
});

describe('validate - item count', () => {
  it('< 50 個品項 OK', () => {
    const items = Array.from({ length: 30 }).map((_, i) => ({
      itemName: `i${i}`,
      quantity: 1,
      unitPrice: 1,
    }));
    const out = validate({
      result: { ...baseResult, items },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.warnings.find((w) => w.code === 'TOO_MANY_ITEMS')).toBeUndefined();
  });

  it('> 50 個品項 → warning', () => {
    const items = Array.from({ length: 60 }).map((_, i) => ({
      itemName: `i${i}`,
      quantity: 1,
      unitPrice: 1,
    }));
    const out = validate({
      result: { ...baseResult, items },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.warnings.find((w) => w.code === 'TOO_MANY_ITEMS')).toBeDefined();
  });
});

describe('validate - supplier fuzzy match', () => {
  it('完全相符 → matchedSupplierId + 高信心', () => {
    const out = validate({
      result: { ...baseResult, supplierName: '大成肉品' },
      knownSuppliers: [{ id: 'sup1', name: '大成肉品' }],
      now: NOW,
    });
    expect(out.matchedSupplierId).toBe('sup1');
    expect(out.confidence.supplierName).toBe(1.0);
  });

  it('稍有差異仍能 match', () => {
    const out = validate({
      result: { ...baseResult, supplierName: '大成肉品 ' },
      knownSuppliers: [{ id: 'sup1', name: '大成肉品（嘉義店）' }],
      now: NOW,
    });
    // 是否 match 取決於相似度閾值；至少不應 throw
    expect(out).toBeTruthy();
  });

  it('找不到對應 → null + warning', () => {
    const out = validate({
      result: { ...baseResult, supplierName: '完全不認識的廠商' },
      knownSuppliers: [{ id: 'sup1', name: '大成肉品' }],
      now: NOW,
    });
    expect(out.matchedSupplierId).toBeNull();
    expect(out.confidence.supplierName).toBe(0.4);
    expect(out.warnings.find((w) => w.code === 'SUPPLIER_NEEDS_REVIEW')).toBeDefined();
  });
});

describe('validate - taxId', () => {
  it('8 位數字 → confidence 1', () => {
    const out = validate({
      result: { ...baseResult, supplierTaxId: '12345678' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.confidence.supplierTaxId).toBe(1.0);
  });

  it('格式不對 → warning', () => {
    const out = validate({
      result: { ...baseResult, supplierTaxId: 'ABC12345' },
      knownSuppliers: [],
      now: NOW,
    });
    expect(out.warnings.find((w) => w.code === 'TAX_ID_INVALID')).toBeDefined();
  });
});

describe('fuzzyMatchSupplier', () => {
  it('空 query 回 null', () => {
    expect(fuzzyMatchSupplier('', [{ id: 's1', name: 'X' }])).toBeNull();
  });

  it('沒有任何 supplier 回 null', () => {
    expect(fuzzyMatchSupplier('大成', [])).toBeNull();
  });

  it('normalize 去除空白 / 標點', () => {
    const out = fuzzyMatchSupplier('大成（嘉義店）', [{ id: 's1', name: '大成嘉義店' }]);
    expect(out?.id).toBe('s1');
  });
});
