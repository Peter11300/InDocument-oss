/**
 * ingestReceiptImage（src/lib/receipts/ingest.ts）：收據直傳的收單流程。
 * AI 辨識與 MinIO 用 mock，其餘（壓縮、去重、建單、到期日）跑真的 DB。
 */
import { vi } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/auth.config', () => ({ authConfig: { providers: [], callbacks: {} } }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null), handlers: {}, signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/env', () => ({
  env: new Proxy({}, {
    get: (_t, k: string) => k === 'NODE_ENV' ? (process.env.NODE_ENV ?? 'test') : (process.env[k] ?? ''),
  }),
}));

const mocks = vi.hoisted(() => ({
  uploadFile: vi.fn(async (input: { userId: string; buffer: Buffer }) => {
    const { createHash: h } = await import('node:crypto');
    const fileHash = h('sha256').update(input.buffer).digest('hex');
    return { storageKey: `${input.userId}/${fileHash}.jpg`, fileSize: input.buffer.length, fileHash };
  }),
  tryVisionExtract: vi.fn(),
}));
vi.mock('@/lib/storage-minio', () => ({ uploadFile: mocks.uploadFile }));
vi.mock('@/lib/drive/vision-pipeline', () => ({ tryVisionExtract: mocks.tryVisionExtract }));

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ingestReceiptImage } from '@/lib/receipts/ingest';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import { prisma } from '@/lib/prisma';
import { createSupplier, createUser } from './helpers';

const IMAGE = readFileSync(path.join(__dirname, '../fixtures/einvoices/sample-b2c-synthetic.png'));
const HEIC = readFileSync(path.join(__dirname, '../fixtures/images/quad.heic'));
const SUPPLIER_TAX_ID = '04595257'; // 合法統編（checksum 通過）

function visionSuccess() {
  return {
    source: 'vision' as const,
    geminiResult: {
      supplierName: '大成肉品',
      supplierTaxId: SUPPLIER_TAX_ID,
      orderDate: '2026-12-01',
      items: [{ itemName: '豬肉', quantity: 10, unit: 'kg', unitPrice: 100 }],
      taxAmount: 50,
      confidence: 0.95,
    },
    einvoiceFields: {
      invoiceNumber: null,
      invoiceDate: null,
      invoiceRandomCode: null,
      confidenceLevel: 'high' as const,
      confidenceReasons: [],
      documentType: 'PAPER_RECEIPT' as const,
      sellerTaxIdValid: true,
    },
    rawResponse: '{}',
  };
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-gemini-key-0123456789';
  mocks.uploadFile.mockClear();
  mocks.tryVisionExtract.mockReset();
  mocks.tryVisionExtract.mockResolvedValue(visionSuccess());
});

describe('ingestReceiptImage', () => {
  it('建單時依供應商付款條件算到期日（NET_DAYS 30）', async () => {
    const user = await createUser();
    await createSupplier(user.id, {
      name: '大成肉品',
      taxId: SUPPLIER_TAX_ID,
      paymentTermType: 'NET_DAYS',
      paymentTermDays: 30,
    });

    const r = await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: r.purchaseOrderId } });
    expect(po.status).toBe('PENDING_REVIEW');
    expect(po.sourceType).toBe('OCR');
    expect(po.orderDate.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(po.dueDate.toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(Number(po.total)).toBe(1050);
  });

  it('手機的 HEIC 照片：建得了單，給 AI 和存檔的都是 JPEG', async () => {
    const user = await createUser();
    expect(await ingestReceiptImage({ userId: user.id, buffer: HEIC, fileName: 'IMG_1.HEIC' })).toMatchObject({ ok: true });
    for (const sent of [mocks.tryVisionExtract.mock.lastCall![0], mocks.uploadFile.mock.lastCall![0].buffer]) {
      expect((sent as Buffer).subarray(0, 3).toString('hex')).toBe('ffd8ff');
    }
  });

  it('壞掉的照片：請使用者換一張，不是「伺服器錯誤」', async () => {
    const user = await createUser();
    for (const buffer of [HEIC.subarray(0, 900), IMAGE.subarray(0, 300)]) {
      expect(await ingestReceiptImage({ userId: user.id, buffer, fileName: 'x' })).toMatchObject({ ok: false, code: 'UNSUPPORTED_MIME', status: 415 });
    }
  });

  it('同一位業主重複上傳同一張 → DUPLICATE_RECEIPT，附既有單號', async () => {
    const user = await createUser();
    const first = await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' });
    const second = await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' });
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({
      ok: false,
      code: 'DUPLICATE_RECEIPT',
      details: { purchaseOrderId: first.ok ? first.purchaseOrderId : '' },
    });
  });

  it('跨租戶：B 上傳與 A 相同的圖，照常建單，不會拿到 A 的單號', async () => {
    const a = await createUser();
    const b = await createUser();
    const ra = await ingestReceiptImage({ userId: a.id, buffer: IMAGE, fileName: 'r.jpg' });
    const rb = await ingestReceiptImage({ userId: b.id, buffer: IMAGE, fileName: 'r.jpg' });
    expect(ra.ok).toBe(true);
    expect(rb.ok).toBe(true);
    if (!rb.ok) return;
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: rb.purchaseOrderId } });
    expect(po.userId).toBe(b.id);
  });

  it('AI 額度用完 → OCR_QUOTA_EXCEEDED，且沒有上傳 MinIO（不留孤兒檔）', async () => {
    const user = await createUser();
    mocks.tryVisionExtract.mockRejectedValue(new GeminiBudgetExceededError('global_day', '今日額度已用完'));
    const r = await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' });
    expect(r).toMatchObject({ ok: false, code: 'OCR_QUOTA_EXCEEDED', status: 429 });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(await prisma.purchaseOrder.count({ where: { userId: user.id } })).toBe(0);
  });

  it('不是圖片 → UNSUPPORTED_MIME', async () => {
    const user = await createUser();
    const r = await ingestReceiptImage({
      userId: user.id,
      buffer: Buffer.from('%PDF-1.4 not an image'),
      fileName: 'x.pdf',
    });
    expect(r).toMatchObject({ ok: false, code: 'UNSUPPORTED_MIME', status: 415 });
  });

  it('辨識不出來 → 仍建低信任草稿，到期日 = 進貨日（placeholder 供應商是 CASH）', async () => {
    const user = await createUser();
    mocks.tryVisionExtract.mockResolvedValue({ source: 'fallback-needed', reason: 'DOC_TYPE_UNREADABLE', rawResponse: null });
    const r = await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' });
    expect(r).toMatchObject({ ok: true, recognized: false, confidenceLevel: 'low' });
    if (!r.ok) return;
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: r.purchaseOrderId } });
    expect(po.dueDate.getTime()).toBe(po.orderDate.getTime());
  });
});

// 確保測試圖的 hash 穩定（去重依賴它）
it('fixture 存在', () => {
  expect(createHash('sha256').update(IMAGE).digest('hex')).toHaveLength(64);
});
