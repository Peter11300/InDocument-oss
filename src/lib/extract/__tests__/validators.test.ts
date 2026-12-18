import { describe, expect, it } from 'vitest';
import {
  isValidTaiwanTaxId,
  isValidInvoiceNumber,
  isValidRandomCode,
  isReasonableInvoiceDate,
  checkTotalSum,
  checkItemsSum,
  computeFinalConfidence,
} from '../validators';

describe('isValidTaiwanTaxId', () => {
  it.each([
    ['12345675', true], //  公開測試用合法統編
    ['04595257', true], //  中華電信
  ])('合法統編 %s', (taxId, expected) => {
    expect(isValidTaiwanTaxId(taxId)).toBe(expected);
  });

  it.each([
    ['12345678', false], //  常見 placeholder，非合法
    ['00000000', false], //  全 0（被 explicit reject）
    ['00001234', false], //  合成樣本印的「賣方 00001234」— checksum 不過，
    //                       推測是商家 POS 內部編號，非真正統編。
    //                       商業意義：上游應視為 suspect、降 confidenceLevel
    ['1234567', false], //  7 碼
    ['123456789', false], //  9 碼
    ['ABCDEFGH', false], //  非數字
    ['1234567A', false], //  混字
  ])('非法統編 %s', (taxId, expected) => {
    expect(isValidTaiwanTaxId(taxId)).toBe(expected);
  });
});

describe('isValidInvoiceNumber', () => {
  it('合法：2 大寫英 + 8 數', () => {
    expect(isValidInvoiceNumber('AB12345678')).toBe(true);
    expect(isValidInvoiceNumber('AB12345678')).toBe(true);
  });
  it('小寫英：不合法', () => {
    expect(isValidInvoiceNumber('ab12345678')).toBe(false);
  });
  it('含 dash：不合法（dash 應該由上游剝除）', () => {
    expect(isValidInvoiceNumber('AB-12345678')).toBe(false);
  });
  it('長度錯：不合法', () => {
    expect(isValidInvoiceNumber('AB1234567')).toBe(false);
    expect(isValidInvoiceNumber('AB123456780')).toBe(false);
  });
});

describe('isValidRandomCode', () => {
  it('4 數合法', () => {
    expect(isValidRandomCode('4321')).toBe(true);
    expect(isValidRandomCode('0001')).toBe(true);
  });
  it('5 數 / 3 數 / 含字母 不合法', () => {
    expect(isValidRandomCode('43210')).toBe(false);
    expect(isValidRandomCode('373')).toBe(false);
    expect(isValidRandomCode('37AB')).toBe(false);
  });
});

describe('isReasonableInvoiceDate', () => {
  const now = new Date('2026-05-10T00:00:00Z');

  it('今天 OK', () => {
    expect(isReasonableInvoiceDate(now, now).ok).toBe(true);
  });
  it('一週前 OK', () => {
    const d = new Date('2026-05-03T00:00:00Z');
    expect(isReasonableInvoiceDate(d, now).ok).toBe(true);
  });
  it('未來日期：FUTURE_DATE', () => {
    const d = new Date('2026-05-11T00:00:00Z');
    const r = isReasonableInvoiceDate(d, now);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('FUTURE_DATE');
  });
  it('6 年前：TOO_OLD', () => {
    const d = new Date('2020-05-09T00:00:00Z');
    const r = isReasonableInvoiceDate(d, now);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('TOO_OLD');
  });
  it('Invalid Date 物件：INVALID_DATE', () => {
    const r = isReasonableInvoiceDate(new Date('NotADate'), now);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('INVALID_DATE');
  });
});

describe('checkTotalSum', () => {
  it('精準對拍 OK', () => {
    expect(checkTotalSum(100, 5, 105).ok).toBe(true);
  });
  it('差 ¢50（容差內）OK', () => {
    expect(checkTotalSum(100, 5.5, 105).ok).toBe(true);
  });
  it('差 $5（超出容差）fail', () => {
    const r = checkTotalSum(100, 5, 110);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('SUM_MISMATCH');
  });
  it('任一 null 跳過', () => {
    expect(checkTotalSum(null, 5, 105).ok).toBe(true);
    expect(checkTotalSum(100, null, 105).ok).toBe(true);
    expect(checkTotalSum(100, 5, null).ok).toBe(true);
  });
});

describe('checkItemsSum', () => {
  it('items 加總 = subtotal OK', () => {
    expect(checkItemsSum([{ amount: 100 }, { amount: 50 }], 150).ok).toBe(true);
  });
  it('差 $5 fail', () => {
    const r = checkItemsSum([{ amount: 100 }, { amount: 50 }], 160);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ITEMS_SUM_MISMATCH');
  });
  it('items 空陣列：跳過（B2C 證明聯沒明細）', () => {
    expect(checkItemsSum([], 150).ok).toBe(true);
  });
  it('subtotal null：跳過', () => {
    expect(checkItemsSum([{ amount: 100 }], null).ok).toBe(true);
  });
});

describe('computeFinalConfidence', () => {
  const allOk = {
    taxIdValid: true,
    invoiceNumberValid: true,
    invoiceDateOk: true,
    sumOk: true,
    itemsSumOk: true,
  };

  it('Gemini high + 全部驗證過 → high', () => {
    const r = computeFinalConfidence({ geminiConfidence: 'high', ...allOk });
    expect(r.level).toBe('high');
    expect(r.reasons).toEqual([]);
  });
  it('Gemini high + 統編 checksum 錯 → medium（B2C 常印 POS 內部碼，非致命）', () => {
    const r = computeFinalConfidence({ ...allOk, geminiConfidence: 'high', taxIdValid: false });
    expect(r.level).toBe('medium');
    expect(r.reasons).toContain('TAX_ID_CHECKSUM_FAIL');
  });
  it('Gemini high + 發票號碼格式錯 → low', () => {
    const r = computeFinalConfidence({ ...allOk, geminiConfidence: 'high', invoiceNumberValid: false });
    expect(r.level).toBe('low');
  });
  it('Gemini high + 日期超範圍 → medium（警示降一級）', () => {
    const r = computeFinalConfidence({ ...allOk, geminiConfidence: 'high', invoiceDateOk: false });
    expect(r.level).toBe('medium');
    expect(r.reasons).toContain('DATE_OUT_OF_RANGE');
  });
  it('Gemini medium + 對拍 fail → low', () => {
    const r = computeFinalConfidence({ ...allOk, geminiConfidence: 'medium', sumOk: false });
    expect(r.level).toBe('low');
  });
  it('Gemini low + 全部過 → low（不會升級）', () => {
    const r = computeFinalConfidence({ ...allOk, geminiConfidence: 'low' });
    expect(r.level).toBe('low');
  });
});
