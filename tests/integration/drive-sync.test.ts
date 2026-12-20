/** Drive 同步：任何檔案數、任何時候額度中斷，多跑幾輪後每張照片都要有結果，不可無聲消失或卡在「辨識中」。 */
import { vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  env: new Proxy({}, { get: (_t, k: string) => (k === 'EXTRACTOR_MODEL' ? 'm' : (process.env[k] ?? '')) }),
}));
const h = vi.hoisted(() => ({
  files: [] as Array<{ id: string; name: string; mimeType: string; modifiedTime: Date; size: null; md5Checksum: null }>,
  vision: vi.fn(),
}));
vi.mock('@/lib/drive/oauth-client', () => ({
  DriveAuthInvalidError: class extends Error {},
  getDriveClient: vi.fn(async () => ({
    files: { get: async ({ fileId }: { fileId: string }) => {
      const f = h.files.find((x) => x.id === fileId)!;
      return { data: { ...f, modifiedTime: f.modifiedTime.toISOString() } };
    } },
  })),
}));
vi.mock('@/lib/drive/folder-bootstrap', () => ({ getCurrentFolderId: vi.fn(async () => 'folder'), ensureInDocumentFolder: vi.fn() }));
vi.mock('@/lib/drive/list-new-files', () => ({
  // 與真的一樣：依修改時間排序、重疊 120 秒、一次最多 50 筆
  listNewFiles: vi.fn(async ({ lastSyncAt }: { lastSyncAt: Date | null }) =>
    h.files.filter((f) => !lastSyncAt || f.modifiedTime.getTime() > lastSyncAt.getTime() - 120_000)
      .sort((a, b) => a.modifiedTime.getTime() - b.modifiedTime.getTime()).slice(0, 50)),
}));
vi.mock('@/lib/drive/download-file', () => ({ downloadFile: vi.fn(async (_d: unknown, id: string) => Buffer.from(id)) }));
vi.mock('@/lib/extract/image-preprocess', () => ({ MAX_BYTES: 1e6, preprocessImage: vi.fn(async (b: Buffer) => ({ buffer: b, fileSize: b.length })) }));
vi.mock('@/lib/image/preprocess', () => ({ preprocessForVision: vi.fn(async (b: Buffer) => ({ buffer: b })) }));
vi.mock('@/lib/storage-minio', () => ({
  uploadFile: vi.fn(async ({ userId, buffer }: { userId: string; buffer: Buffer }) => ({ storageKey: `${userId}/${buffer}`, fileSize: 1, fileHash: String(buffer) })),
}));
vi.mock('@/lib/drive/vision-pipeline', () => ({ tryVisionExtract: h.vision }));

import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { prisma } from '@/lib/prisma';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import { syncUserDrive } from '@/lib/drive/sync';
import { createUser } from './helpers';

const face = (invoiceNumber: string) => ({
  source: 'vision',
  geminiResult: { supplierName: '大成肉品', supplierTaxId: null, orderDate: '2026-12-01', items: [{ itemName: 'x', quantity: 1, unitPrice: 100 }], total: 100, confidence: 0.9 },
  einvoiceFields: { invoiceNumber, invoiceDate: null, invoiceRandomCode: null, confidenceLevel: 'high', confidenceReasons: [], documentType: 'EINVOICE_B2C', sellerTaxIdValid: true },
  rawResponse: '{}',
});
const setFiles = (n: number) => {
  h.files = Array.from({ length: n }, (_, i) => ({
    id: `f${i}`, name: `f${i}.jpg`, mimeType: 'image/jpeg', modifiedTime: new Date(Date.now() - (n - i) * 600_000), size: null, md5Checksum: null,
  }));
};
/** 讓失敗檔的 15 分鐘冷卻視為已過 */
const coolDown = () => prisma.$executeRaw`UPDATE drive_files SET "processedAt" = "processedAt" - interval '20 minutes' WHERE status = 'failed'`;

beforeEach(async () => {
  h.vision.mockReset();
  process.env.OCR_DAILY_LIMIT_PER_USER = '1000';
  process.env.GEMINI_GLOBAL_DAILY_LIMIT = '1000';
});

describe('syncUserDrive', () => {
  it('任意張數、任意時點額度中斷：最後每張都建成草稿，沒有卡在 processing', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 60 }), fc.array(fc.constantFrom('ok', 'ok', 'ok', 'user_day', 'global_rpm'), { maxLength: 20 }), async (n, script) => {
        await prisma.driveFile.deleteMany({});
        await prisma.purchaseOrder.deleteMany({});
        const user = await createUser({ email: `${Math.random()}@t.local` });
        setFiles(n);
        let calls = 0;
        h.vision.mockImplementation(async (b: Buffer) => {
          const s = script[calls++] ?? 'ok';
          if (s !== 'ok') throw new GeminiBudgetExceededError(s as 'user_day', s);
          return face(String(b));
        });
        for (let round = 0; round < Math.ceil(n / 10) + script.length + 2; round++) {
          await syncUserDrive(user.id).catch((e) => { if (!(e instanceof GeminiBudgetExceededError)) throw e; });
          expect(await prisma.driveFile.count({ where: { status: 'processing' } })).toBe(0);
          await coolDown();
        }
        expect(await prisma.driveFile.count({ where: { status: 'processed' } })).toBe(n);
        expect(await prisma.purchaseOrder.count({ where: { userId: user.id } })).toBe(n);
      }),
      { numRuns: 12 },
    );
  }, 180_000);

  it('同一張發票放兩次：第二張標成重複，不再重試耗額度', async () => {
    const user = await createUser();
    setFiles(2);
    h.vision.mockResolvedValue(face('AB12345678'));
    await syncUserDrive(user.id);
    await coolDown();
    await syncUserDrive(user.id);
    expect(h.vision).toHaveBeenCalledTimes(2);
    expect((await prisma.driveFile.findMany({ orderBy: { id: 'asc' } })).map((f) => f.status)).toEqual(['processed', 'duplicate']);
  });
});
