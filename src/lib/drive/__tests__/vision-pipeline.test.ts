import { describe, it, expect, vi, beforeEach } from 'vitest';

// 必須在 import vision-pipeline 之前 mock einvoice-vision
const mockExtract = vi.fn();
vi.mock('../../extract/einvoice-vision', () => ({
  extractEinvoiceFromImage: (args: unknown) => mockExtract(args),
}));

import { tryVisionExtract } from '../vision-pipeline';

const VALID_B2C = {
  documentType: 'EINVOICE_B2C' as const,
  confidence: 'high' as const,
  invoiceNumber: 'AB12345678',
  invoiceDate: '2026-03-03',
  invoicePeriod: '115年03-04月',
  randomCode: '4321',
  sellerTaxId: '00001234', // checksum 不過（B2C POS 內部碼）
  sellerName: 'SAMPLE CAFE',
  buyerTaxId: null,
  totalAmount: 350,
  subtotal: null,
  taxAmount: null,
  taxRate: null,
  items: [],
  notes: null,
  fieldsActuallyVisible: ['invoiceNumber', 'sellerTaxId', 'totalAmount'],
  rejectReason: null,
};

const VALID_B2B = {
  documentType: 'EINVOICE_B2B' as const,
  confidence: 'high' as const,
  invoiceNumber: 'AB12345678',
  invoiceDate: '2026-04-15',
  invoicePeriod: '115年03-04月',
  randomCode: '5566',
  sellerTaxId: '12345675', // 合法 checksum
  sellerName: '大成肉品有限公司',
  buyerTaxId: '04595257',
  totalAmount: 10500,
  subtotal: 10000,
  taxAmount: 500,
  taxRate: 0.05,
  items: [
    { name: '豬肉', quantity: 50, unitPrice: 200, amount: 10000 },
  ],
  notes: null,
  fieldsActuallyVisible: ['invoiceNumber', 'sellerTaxId', 'buyerTaxId', 'totalAmount'],
  rejectReason: null,
};

describe('tryVisionExtract', () => {
  beforeEach(() => {
    mockExtract.mockReset();
  });

  it('B2C valid → source=vision, geminiResult 適配，einvoiceFields 完整', async () => {
    mockExtract.mockResolvedValueOnce({
      result: VALID_B2C,
      rawResponse: '{...}',
      tokensIn: 800,
      tokensOut: 150,
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('vision');
    if (out.source !== 'vision') return;

    // 適配 GeminiResult
    expect(out.geminiResult.supplierName).toBe('SAMPLE CAFE');
    expect(out.geminiResult.supplierTaxId).toBe('00001234');
    expect(out.geminiResult.orderDate).toBe('2026-03-03');
    expect(out.geminiResult.total).toBe(350);
    expect(out.geminiResult.items).toEqual([]);
    expect(out.geminiResult.confidence).toBe(0.6); // 'medium' due to taxId fail

    // einvoice 額外欄位
    expect(out.einvoiceFields.invoiceNumber).toBe('AB12345678');
    expect(out.einvoiceFields.invoiceDate?.toISOString()).toContain('2026-03-03');
    expect(out.einvoiceFields.invoiceRandomCode).toBe('4321');
    expect(out.einvoiceFields.documentType).toBe('EINVOICE_B2C');
    expect(out.einvoiceFields.confidenceLevel).toBe('medium'); // taxId fail 降一級
    expect(out.einvoiceFields.confidenceReasons).toContain('TAX_ID_CHECKSUM_FAIL');
    expect(out.einvoiceFields.sellerTaxIdValid).toBe(false);
  });

  it('B2B valid + 統編合法 → confidenceLevel=high', async () => {
    mockExtract.mockResolvedValueOnce({
      result: VALID_B2B,
      rawResponse: '{...}',
      tokensIn: 900,
      tokensOut: 200,
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('vision');
    if (out.source !== 'vision') return;

    expect(out.einvoiceFields.confidenceLevel).toBe('high');
    expect(out.einvoiceFields.confidenceReasons).toEqual([]);
    expect(out.einvoiceFields.sellerTaxIdValid).toBe(true);
    expect(out.geminiResult.items).toHaveLength(1);
    expect(out.geminiResult.items[0].itemName).toBe('豬肉');
  });

  it('UNREADABLE → fallback', async () => {
    mockExtract.mockResolvedValueOnce({
      result: {
        documentType: 'UNREADABLE',
        confidence: 'low',
        items: [],
        fieldsActuallyVisible: [],
        rejectReason: '反光太嚴重',
      },
      rawResponse: '{...}',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
    if (out.source !== 'fallback-needed') return;
    expect(out.reason).toContain('UNREADABLE');
    expect(out.reason).toContain('反光太嚴重');
  });

  it('OTHER (非發票) → fallback', async () => {
    mockExtract.mockResolvedValueOnce({
      result: {
        documentType: 'OTHER',
        confidence: 'low',
        items: [],
        fieldsActuallyVisible: [],
        rejectReason: '看起來是菜單',
      },
      rawResponse: '{...}',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
  });

  it('EINVOICE_B2C 但沒 invoiceNumber → fallback（怪異情境）', async () => {
    mockExtract.mockResolvedValueOnce({
      result: { ...VALID_B2C, invoiceNumber: null },
      rawResponse: '{...}',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
    if (out.source !== 'fallback-needed') return;
    expect(out.reason).toBe('EINVOICE_NO_INVOICE_NUMBER');
  });

  it('PAPER_RECEIPT 沒 invoiceNumber → fallback 走 Drive OCR', async () => {
    mockExtract.mockResolvedValueOnce({
      result: {
        documentType: 'PAPER_RECEIPT',
        confidence: 'medium',
        invoiceNumber: null,
        sellerName: '路邊小吃',
        totalAmount: 120,
        items: [],
        fieldsActuallyVisible: ['sellerName', 'totalAmount'],
      },
      rawResponse: '{...}',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
    if (out.source !== 'fallback-needed') return;
    expect(out.reason).toBe('PAPER_RECEIPT_NO_INVOICE_NUMBER');
  });

  it('invoiceNumber 格式錯（非標準 2 字母 + 8 數字）→ fallback', async () => {
    mockExtract.mockResolvedValueOnce({
      result: { ...VALID_B2C, invoiceNumber: 'BAD123' },
      rawResponse: '{...}',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
    if (out.source !== 'fallback-needed') return;
    expect(out.reason).toContain('INVOICE_NUMBER_FORMAT_FAIL');
  });

  it('Vision call 整個失敗 → fallback', async () => {
    mockExtract.mockResolvedValueOnce({
      result: null,
      rawResponse: 'broken',
      error: 'JSON_PARSE_FAIL',
    });

    const out = await tryVisionExtract(Buffer.from([0xff]));
    expect(out.source).toBe('fallback-needed');
    if (out.source !== 'fallback-needed') return;
    expect(out.reason).toBe('JSON_PARSE_FAIL');
    expect(out.rawResponse).toBe('broken');
  });
});
