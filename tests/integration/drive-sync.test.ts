/** Drive 同步：任何檔案數、任何時候額度中斷，多跑幾輪後每張照片都要有結果，不可無聲消失或卡在「辨識中」。 */
import { vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  env: new Proxy({}, { get: (_t, k: string) => (k === 'EXTRACTOR_MODEL' ? 'm' : (process.env[k] ?? '')) }),
}));
const h = vi.hoisted(() => ({
  files: [] as Array<{ id: string; name: string; mimeType: string; modifiedTime: Date; size: number | null; md5Checksum: null }>,
  pageSize: 1000,
  vision: vi.fn(),
}));
vi.mock('@/lib/drive/oauth-client', () => ({
  DriveAuthInvalidError: class extends Error {},
  needsReauth: () => false,
  withDriveAuth: vi.fn(async (_id: string, fn: (d: unknown) => unknown) => fn({
    files: {
      get: async ({ fileId }: { fileId: string }) => {
        const f = h.files.find((x) => x.id === fileId)!;
        return { data: { ...f, modifiedTime: f.modifiedTime.toISOString() } };
      },
      // 照 Google 的規則：q 有給修改時間才過濾、orderBy 決定順序、一頁最多 pageSize 筆
      list: async ({ q, orderBy, pageSize, pageToken }: { q: string; orderBy: string; pageSize: number; pageToken?: string }) => {
        const since = /modifiedTime > '([^']+)'/.exec(q)?.[1];
        const sign = orderBy.includes('desc') ? -1 : 1;
        const all = h.files
          .filter((f) => !since || f.modifiedTime > new Date(since))
          .sort((a, b) => sign * (a.modifiedTime.getTime() - b.modifiedTime.getTime()));
        const from = Number(pageToken ?? 0);
        const size = Math.min(pageSize, h.pageSize);
        return {
          data: {
            files: all.slice(from, from + size).map((f) => ({ ...f, modifiedTime: f.modifiedTime.toISOString() })),
            nextPageToken: from + size < all.length ? String(from + size) : undefined,
          },
        };
      },
    },
  })),
}));
vi.mock('@/lib/drive/folder-bootstrap', () => ({ getCurrentFolderId: vi.fn(async () => 'folder'), ensureInDocumentFolder: vi.fn() }));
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
import { GeminiBudgetExceededError, reserveGeminiBudget } from '@/lib/gemini-budget';
import { downloadFile } from '@/lib/drive/download-file';
import { syncUserDrive } from '@/lib/drive/sync';
import { createUser } from './helpers';

const face = (invoiceNumber: string) => ({
  source: 'vision',
  geminiResult: { supplierName: '大成肉品', supplierTaxId: null, orderDate: '2026-12-01', items: [{ itemName: 'x', quantity: 1, unitPrice: 100 }], total: 100, confidence: 0.9 },
  einvoiceFields: { invoiceNumber, invoiceDate: null, invoiceRandomCode: null, confidenceLevel: 'high', confidenceReasons: [], documentType: 'EINVOICE_B2C', sellerTaxIdValid: true },
  rawResponse: '{}',
});
const photo = (id: string, modifiedTime: number) => ({
  id, name: `${id}.jpg`, mimeType: 'image/jpeg', modifiedTime: new Date(modifiedTime), size: null, md5Checksum: null,
});
const setFiles = (n: number) => {
  h.files = Array.from({ length: n }, (_, i) => photo(`f${i}`, Date.now() - (n - i) * 600_000));
};
/** 讓失敗檔的 15 分鐘冷卻視為已過 */
const coolDown = () => prisma.$executeRaw`UPDATE drive_files SET "processedAt" = "processedAt" - interval '20 minutes' WHERE status = 'failed'`;

beforeEach(async () => {
  h.vision.mockReset();
  h.pageSize = 1000;
  vi.mocked(downloadFile).mockImplementation(async (_d, id) => Buffer.from(id));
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
  }, 600_000);

  it('任意時點、任意修改時間放進來的照片：最後每張都建成草稿（舊 bug：用修改時間當進度，之後才出現的舊照片永遠讀不到）', async () => {
    const DAY = 86_400_000;
    // 修改時間：很久以前、同一瞬間、剛剛、比伺服器時鐘還快
    const age = fc.constantFrom(400 * DAY, DAY, 60_000, 60_000, 0, -5_000);
    const batch = fc.array(age, { maxLength: 25 });
    await fc.assert(
      fc.asyncProperty(fc.array(batch, { minLength: 1, maxLength: 4 }), fc.boolean(), fc.integer({ min: 3, max: 60 }), async (batches, midSync, pageSize) => {
        await prisma.driveFile.deleteMany({});
        await prisma.purchaseOrder.deleteMany({});
        const user = await createUser({ email: `${Math.random()}@t.local` });
        h.files = [];
        h.pageSize = pageSize;
        h.vision.mockClear();
        const t0 = Date.now();
        const waiting = batches.map((b, i) => b.map((ms, j) => photo(`b${i}-${j}`, t0 - ms)));
        const total = waiting.flat().length;
        const drop = () => h.files.push(...(waiting.shift() ?? []));
        h.vision.mockImplementation(async (b: Buffer) => {
          if (midSync) drop(); // 同步進行到一半，使用者又放了照片
          return face(String(b));
        });
        for (let round = 0; round < batches.length + Math.ceil(total / 10) + 1; round++) {
          drop();
          await syncUserDrive(user.id);
        }
        const done = await prisma.driveFile.findMany({ where: { status: 'processed' }, select: { id: true } });
        expect(done.length).toBe(total);
        expect(await prisma.purchaseOrder.count({ where: { userId: user.id } })).toBe(total);
        expect(h.vision.mock.calls.length).toBe(total); // 每張只辨識一次，不浪費額度
      }),
      { numRuns: 12 },
    );
  }, 600_000);

  it('剛放的先處理：補一大批舊照片時，今天的收據不用排在後面等好幾天', async () => {
    const user = await createUser();
    setFiles(30);
    h.files.push(photo('today', Date.now()));
    h.vision.mockImplementation(async (b: Buffer) => face(String(b)));
    await syncUserDrive(user.id);
    expect(await prisma.driveFile.count({ where: { id: 'today', status: 'processed' } })).toBe(1);
  });

  it('處理到一半程式重啟的照片：不當成新檔每輪重跑，冷卻後才再試（會讓程式當掉的照片不可每 5 分鐘打掛一次）', async () => {
    const user = await createUser();
    h.files = [photo('boom', Date.now() - 60_000)];
    await prisma.driveFile.create({
      data: { id: 'boom', userId: user.id, fileName: 'boom.jpg', mimeType: 'image/jpeg', driveModifiedTime: h.files[0].modifiedTime, status: 'processing' },
    });
    h.vision.mockImplementation(async (b: Buffer) => face(String(b)));
    await syncUserDrive(user.id);
    expect(h.vision).not.toHaveBeenCalled();
    await prisma.$executeRaw`UPDATE drive_files SET "processedAt" = "processedAt" - interval '20 minutes'`;
    await syncUserDrive(user.id);
    expect(await prisma.driveFile.count({ where: { status: 'processed' } })).toBe(1);
  });

  it('重試次數：真的失敗才加，額度用完不算；愈多次隔愈久', async () => {
    const user = await createUser();
    h.files = [photo('p', Date.now() - 60_000)];
    const attempts = async () => (await prisma.driveFile.findUniqueOrThrow({ where: { id: 'p' } })).attempts;
    const wait = (minutes: number) => prisma.$executeRaw`UPDATE drive_files SET "processedAt" = "processedAt" - ${minutes}::int * interval '1 minute'`;
    h.vision.mockRejectedValue(new Error('AI 壞了'));
    await syncUserDrive(user.id);
    expect(await attempts()).toBe(1);
    await wait(16);
    await syncUserDrive(user.id);
    expect(await attempts()).toBe(2);
    await wait(16); // 第二次之後要隔 30 分鐘
    await syncUserDrive(user.id);
    expect(await attempts()).toBe(2);
    await wait(16);
    h.vision.mockRejectedValue(new GeminiBudgetExceededError('user_day', '用完'));
    await syncUserDrive(user.id);
    expect(await attempts()).toBe(2);
  });

  it('補一大批很久以前的照片：每天最多用一半額度，今天的收據照常辨識；舊照片不給高信任（可能已手動登打過）', async () => {
    process.env.OCR_DAILY_LIMIT_PER_USER = '20';
    process.env.GEMINI_GLOBAL_RPM_LIMIT = '1000';
    const user = await createUser();
    h.files = Array.from({ length: 30 }, (_, i) => photo(`old${i}`, Date.now() - (60 + i) * 86_400_000));
    h.vision.mockImplementation(async (b: Buffer) => {
      await reserveGeminiBudget({ userId: user.id });
      return face(String(b));
    });
    for (let i = 0; i < 4; i++) await syncUserDrive(user.id);
    expect(await prisma.driveFile.count()).toBe(10);
    h.files.push(photo('today', Date.now()));
    await syncUserDrive(user.id);
    const level = async (id: string) => (await prisma.purchaseOrder.findFirstOrThrow({ where: { driveFileId: id } })).confidenceLevel;
    expect(await level('today')).toBe('high');
    expect(await level('old0')).toBe('medium');
  });

  it('超過 20MB 的照片：看清單的大小就略過，不下載', async () => {
    const user = await createUser();
    h.files = [{ ...photo('huge', Date.now()), size: 30_000_000 }];
    vi.mocked(downloadFile).mockClear();
    await syncUserDrive(user.id);
    expect(downloadFile).not.toHaveBeenCalled();
    expect((await prisma.driveFile.findUniqueOrThrow({ where: { id: 'huge' } })).status).toBe('skipped');
  });

  it('捨棄草稿後，同一個檔案重新放進資料夾 → 重新建單；沒捨棄 → 仍視為重複', async () => {
    const user = await createUser();
    vi.mocked(downloadFile).mockResolvedValue(Buffer.from('同一張照片'));
    h.vision.mockResolvedValue({ ...face(''), einvoiceFields: { ...face('').einvoiceFields, invoiceNumber: null } });
    h.files = [photo('first', Date.now() - 3000)];
    await syncUserDrive(user.id);
    h.files.push(photo('again', Date.now() - 2000));
    await syncUserDrive(user.id);
    expect((await prisma.driveFile.findUniqueOrThrow({ where: { id: 'again' } })).status).toBe('duplicate');

    await prisma.purchaseOrder.updateMany({ data: { discardedAt: new Date() } });
    h.files.push(photo('third', Date.now() - 1000));
    await syncUserDrive(user.id);
    expect((await prisma.driveFile.findUniqueOrThrow({ where: { id: 'third' } })).status).toBe('processed');
    const live = await prisma.purchaseOrder.findMany({ where: { discardedAt: null }, include: { attachments: true } });
    expect(live).toHaveLength(1);
    expect(live[0].attachments).toHaveLength(1); // 圖要跟到新單上
  });

  it('同一張發票放兩次：第二張標成重複，不再重試耗額度', async () => {
    const user = await createUser();
    setFiles(2);
    h.vision.mockResolvedValue(face('AB12345678'));
    await syncUserDrive(user.id);
    await coolDown();
    await syncUserDrive(user.id);
    expect(h.vision).toHaveBeenCalledTimes(2);
    expect((await prisma.driveFile.findMany()).map((f) => f.status).sort()).toEqual(['duplicate', 'processed']);
  });
});
