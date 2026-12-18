import { describe, it, expect } from 'vitest';
import { parseGeminiResult, maskPII, maskRawText } from '../parse-result';

describe('parseGeminiResult', () => {
  it('valid JSON + valid schema → result', () => {
    const json = JSON.stringify({
      supplierName: '大成肉品',
      supplierTaxId: '12345678',
      orderDate: '2026-05-06',
      items: [{ itemName: '豬肉', quantity: 50, unit: 'kg', unitPrice: 168 }],
      total: 8400,
      confidence: 0.85,
    });
    const { result, error } = parseGeminiResult(json);
    expect(error).toBeUndefined();
    expect(result?.supplierName).toBe('大成肉品');
    expect(result?.items).toHaveLength(1);
  });

  it('壞 JSON → INVALID_JSON', () => {
    const { result, error } = parseGeminiResult('not json');
    expect(result).toBeNull();
    expect(error).toMatch(/INVALID_JSON/);
  });

  it('schema 缺 items / confidence → SCHEMA_FAIL', () => {
    const { result, error } = parseGeminiResult(JSON.stringify({ supplierName: 'X' }));
    expect(result).toBeNull();
    expect(error).toMatch(/SCHEMA_FAIL/);
  });
});

describe('maskPII', () => {
  it('itemName 含手機 → 遮罩', () => {
    const out = maskPII({
      items: [{ itemName: '聯絡人 0912345678 訂購' }],
      confidence: 1,
    });
    expect(out.items[0].itemName).toBe('聯絡人 [已遮罩] 訂購');
  });

  it('notes 含市話 + email → 都遮罩', () => {
    const out = maskPII({
      items: [],
      notes: '電話 02-12345678 信箱 a@b.com',
      confidence: 1,
    });
    expect(out.notes).toContain('[已遮罩]');
    expect(out.notes).not.toContain('a@b.com');
    expect(out.notes).not.toContain('02-12345678');
  });

  it('身分證號 → 遮罩', () => {
    const out = maskPII({
      items: [{ itemName: 'A123456789 驗證' }],
      confidence: 1,
    });
    expect(out.items[0].itemName).toBe('[已遮罩] 驗證');
  });

  it('supplierName 含手機 → 遮罩，但純公司名保留', () => {
    const out1 = maskPII({
      items: [],
      supplierName: '王老闆 0912345678',
      confidence: 1,
    });
    expect(out1.supplierName).toBe('王老闆 [已遮罩]');

    const out2 = maskPII({
      items: [],
      supplierName: '大成肉品有限公司',
      confidence: 1,
    });
    expect(out2.supplierName).toBe('大成肉品有限公司');
  });

  it('正常品名不會被誤遮罩', () => {
    const out = maskPII({
      items: [
        { itemName: '豬肉 50kg' },
        { itemName: '蔬菜一箱 100元' },
      ],
      confidence: 1,
    });
    expect(out.items[0].itemName).toBe('豬肉 50kg');
    expect(out.items[1].itemName).toBe('蔬菜一箱 100元');
  });
});

describe('maskRawText', () => {
  it('純文字 OCR 中所有 PII 都遮罩', () => {
    const raw = `大成肉品
聯絡人：王老闆 0912-345-678
電話 02 12345678
身分證 A123456789
信箱 boss@example.com`;
    const out = maskRawText(raw);
    expect(out).not.toContain('0912');
    expect(out).not.toContain('A123456789');
    expect(out).not.toContain('boss@example.com');
    expect(out).toContain('大成肉品');
  });
});
