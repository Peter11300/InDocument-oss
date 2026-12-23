/**
 * Drive 授權失效：要標記、要看得到、重新登入後自動接續。
 *
 * 以前授權失效後，同步每 5 分鐘失敗一次，卻沒有標記也沒有紀錄，使用者不會發現。
 * 這裡只假造 Google 的回應，oauth-client、排程路由、圖片處理都跑真的。
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  onTokens: [] as Array<(t: Record<string, unknown>) => void>,
  vision: vi.fn(),
  upload: vi.fn(),
  authEvents: null as null | { signIn: (m: unknown) => Promise<void> },
}));
vi.mock('googleapis/build/src/apis/drive', () => ({
  auth: {
    OAuth2: class {
      setCredentials() {}
      on(_event: string, fn: (t: Record<string, unknown>) => void) {
        h.onTokens.push(fn);
      }
    },
  },
  drive: () => ({ files: { list: h.list, get: h.get } }),
}));
vi.mock('next-auth', () => ({
  default: (config: { events: typeof h.authEvents }) => {
    h.authEvents = config.events;
    return {};
  },
}));
vi.mock('@/lib/drive/vision-pipeline', () => ({ tryVisionExtract: h.vision }));
vi.mock('@/lib/storage-minio', () => ({ uploadFile: h.upload }));

import { NextRequest } from 'next/server';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import { prisma } from '@/lib/prisma';
import { POST } from '@/app/api/cron/drive-sync/route';
import { createUser } from './helpers';

const LAST_SYNC = new Date('2026-06-10T00:00:00Z');
const HEIC = readFileSync('tests/fixtures/images/quad.heic');
const MINUTE = 60_000;
const DRIVE = 'https://www.googleapis.com/auth/drive';
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
const invalidGrant = () =>
  Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant' } } });

async function driveUser(refreshToken = 'old-token') {
  const user = await createUser();
  await prisma.user.update({
    where: { id: user.id },
    data: { driveSyncEnabled: true, driveFolderId: 'folder', driveLastSyncAt: LAST_SYNC },
  });
  await prisma.account.create({
    data: { userId: user.id, type: 'oidc', provider: 'google', providerAccountId: `g-${user.id}`, refresh_token: refreshToken, access_token: 'a' },
  });
  return user;
}
const state = (id: string) =>
  prisma.user.findUniqueOrThrow({
    where: { id },
    select: { driveSyncEnabled: true, driveAuthInvalid: true, driveLastSyncAt: true },
  });
async function runCron() {
  const res = await POST(new NextRequest('http://t/api/cron/drive-sync', { method: 'POST', headers: { 'x-cron-secret': 's' } }));
  return res.json();
}
async function signInAgain(userId: string, refresh_token?: string, extra: Record<string, unknown> = {}) {
  await vi.importActual('@/lib/auth');
  await h.authEvents!.signIn({
    user: { id: userId, email: 'x@t.local' },
    account: { provider: 'google', providerAccountId: `g-${userId}`, refresh_token, ...extra },
  });
}
const driveImage = (id: string) => ({ id, name: `${id}.heic`, mimeType: 'image/heif', modifiedTime: '2026-06-20T00:00:00Z' });
const httpError = (status: number, reason = 'x') =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: { code: status, errors: [{ reason }] } } } });
/** 下載得到的照片；內容各不相同，才不會被當成重複檔 */
function serveImages(content: (id: string) => Buffer = () => HEIC) {
  let n = 0;
  h.get.mockImplementation(async (p: { fileId: string; alt?: string }) =>
    p.alt === 'media' ? { data: content(p.fileId) } : { data: driveImage(p.fileId) });
  h.upload.mockImplementation(async () => ({ storageKey: `k/${++n}`, fileSize: 1, fileHash: `h${n}` }));
}
const failedFile = (userId: string, id: string, processedAt: Date, attempts = 1, errorCode = 'UNKNOWN') =>
  prisma.driveFile.create({
    data: { id, userId, fileName: `${id}.heic`, mimeType: 'image/heif', driveModifiedTime: LAST_SYNC, status: 'failed', errorCode, processedAt, attempts },
  });
const statusOf = async (id: string) => (await prisma.driveFile.findUniqueOrThrow({ where: { id } })).status;

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  process.env.DRIVE_SYNC_ENABLED = 'true';
  process.env.CRON_SECRET = 's';
  process.env.OCR_DAILY_LIMIT_PER_USER = '1000';
  process.env.GEMINI_GLOBAL_DAILY_LIMIT = '1000';
  h.onTokens.length = 0;
  h.list.mockReset().mockResolvedValue({ data: { files: [] } });
  h.get.mockReset();
  h.vision.mockReset().mockResolvedValue({
    source: 'vision',
    geminiResult: { supplierName: '示範肉品行', supplierTaxId: null, orderDate: '2026-06-12', items: [{ itemName: 'x', quantity: 1, unitPrice: 100 }], total: 100, confidence: 0.9 },
    einvoiceFields: { invoiceNumber: null, invoiceDate: null, invoiceRandomCode: null, confidenceLevel: 'low', confidenceReasons: [], documentType: 'OTHER', sellerTaxIdValid: false },
    rawResponse: '{}',
  });
  h.upload.mockReset().mockImplementation(async ({ buffer }: { buffer: Buffer }) => ({ storageKey: `k/${buffer.length}`, fileSize: buffer.length, fileHash: `h${buffer.length}` }));
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Drive 授權失效', () => {
  it('授權過期：標記失效、不動上次同步時間（照片才補得回來），不影響別人', async () => {
    const broken = await driveUser();
    const fine = await driveUser();
    h.list.mockRejectedValueOnce(invalidGrant());

    expect(await runCron()).toMatchObject({ ok: true, users: 2, authInvalid: 1, errors: 0 });

    const states = [await state(broken.id), await state(fine.id)];
    const failed = states.filter((s) => s.driveAuthInvalid);
    expect(failed).toHaveLength(1);
    // 使用者沒有解除連結：開關要維持，重新登入後才會自動接續
    expect(failed[0]).toMatchObject({ driveSyncEnabled: true, driveLastSyncAt: LAST_SYNC });
    expect(states.find((s) => !s.driveAuthInvalid)!.driveLastSyncAt!.getTime()).toBeGreaterThan(LAST_SYNC.getTime());

    // 已知失效的不必每 5 分鐘再問一次 Google
    expect(await runCron()).toMatchObject({ users: 1 });
  });

  it('同意畫面沒勾 Drive 權限：也要請使用者重新連結', async () => {
    const user = await driveUser();
    h.list.mockRejectedValueOnce(
      Object.assign(new Error('Insufficient Permission'), {
        response: { status: 403, data: { error: { code: 403, errors: [{ reason: 'insufficientPermissions' }] } } },
      }),
    );
    expect(await runCron()).toMatchObject({ authInvalid: 1 });
    expect((await state(user.id)).driveAuthInvalid).toBe(true);
  });

  it('Google 暫時出錯：不叫使用者重新連結，但要計數並留下紀錄', async () => {
    const user = await driveUser();
    h.list.mockRejectedValueOnce(Object.assign(new Error('Backend Error'), { response: { status: 500, data: {} } }));
    expect(await runCron()).toMatchObject({ errors: 1, authInvalid: 0 });
    expect((await state(user.id)).driveAuthInvalid).toBe(false);
    expect(errorLog).toHaveBeenCalledWith('[drive-sync] 同步失敗', user.id, 'Backend Error');
  });

  it('重新登入後自動接續：斷線期間的新照片，和斷線前失敗的舊照片都會建單', async () => {
    const user = await driveUser();
    h.list.mockRejectedValueOnce(invalidGrant());
    await runCron();
    await failedFile(user.id, 'old', LAST_SYNC);

    await signInAgain(user.id, 'new-token');
    expect(await state(user.id)).toMatchObject({ driveSyncEnabled: true, driveAuthInvalid: false });

    h.list.mockResolvedValue({ data: { files: [driveImage('new')] } });
    serveImages();

    expect(await runCron()).toMatchObject({ processed: 2, failed: 0, errors: 0 });
    expect(await prisma.purchaseOrder.count({ where: { userId: user.id, status: 'PENDING_REVIEW' } })).toBe(2);
  });

  it('登入時沒拿到新的授權：失效標記要留著，不能假裝修好了', async () => {
    const user = await driveUser();
    await prisma.user.update({ where: { id: user.id }, data: { driveAuthInvalid: true } });
    await signInAgain(user.id, undefined);
    expect((await state(user.id)).driveAuthInvalid).toBe(true);
  });

  it('Google 換發的權杖會存回資料庫', async () => {
    const user = await driveUser();
    await runCron();
    h.onTokens[0]({ access_token: 'fresh', expiry_date: 1_800_000_000_000 });
    await vi.waitFor(async () =>
      expect(await prisma.account.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({ access_token: 'fresh', expires_at: 1_800_000_000 }));
  });

  it('Drive 權限只勾一部分：Google 不會報錯、只會少列照片，所以要主動擋下', async () => {
    const user = await driveUser();
    await prisma.account.updateMany({ where: { userId: user.id }, data: { scope: `openid ${DRIVE}.file` } });
    expect(await runCron()).toMatchObject({ authInvalid: 1 });
    expect(await state(user.id)).toMatchObject({ driveAuthInvalid: true, driveLastSyncAt: LAST_SYNC });

    await signInAgain(user.id, 'new', { scope: `openid ${DRIVE}.readonly` });
    expect((await state(user.id)).driveAuthInvalid).toBe(true);
    await signInAgain(user.id, 'new', { scope: `openid ${DRIVE}.readonly ${DRIVE}.file` });
    expect((await state(user.id)).driveAuthInvalid).toBe(false);
  });

  it('處理到一半授權才失效：也要標記，那張照片重新連結後補得回來', async () => {
    const user = await driveUser();
    h.list.mockResolvedValue({ data: { files: [driveImage('p')] } });
    h.get.mockRejectedValueOnce(invalidGrant());
    expect(await runCron()).toMatchObject({ authInvalid: 1 });
    expect(await state(user.id)).toMatchObject({ driveAuthInvalid: true, driveLastSyncAt: LAST_SYNC });

    await signInAgain(user.id, 'new');
    await prisma.driveFile.update({ where: { id: 'p' }, data: { processedAt: ago(20) } });
    serveImages();
    expect(await runCron()).toMatchObject({ processed: 1 });
  });

  it('同步途中使用者重新登入：舊權杖的失敗不可把剛修好的授權又標成失效', async () => {
    const user = await driveUser();
    h.list.mockImplementation(async () => {
      await signInAgain(user.id, 'new-token');
      throw invalidGrant();
    });
    expect(await runCron()).toMatchObject({ authInvalid: 1 });
    expect((await state(user.id)).driveAuthInvalid).toBe(false);
  });

  it('登入成另一個 Google 帳號：不能當成修好了，換發的權杖也不能寫到別的帳號', async () => {
    const user = await driveUser();
    const other = await prisma.account.create({
      data: { userId: user.id, type: 'oidc', provider: 'google', providerAccountId: 'g-other', refresh_token: 'other', access_token: 'other' },
    });
    await runCron();
    h.onTokens[0]({ access_token: 'fresh' });
    await vi.waitFor(async () =>
      expect(await prisma.account.findUniqueOrThrow({ where: { provider_providerAccountId: { provider: 'google', providerAccountId: `g-${user.id}` } } })).toMatchObject({ access_token: 'fresh' }));
    expect((await prisma.account.findUniqueOrThrow({ where: { id: other.id } })).access_token).toBe('other');

    await prisma.user.update({ where: { id: user.id }, data: { driveAuthInvalid: true } });
    await signInAgain(user.id, 'new', { providerAccountId: 'g-other' });
    expect((await state(user.id)).driveAuthInvalid).toBe(true);
  });
});

describe('失敗照片的重試', () => {
  it('壞照片不能讓同步卡死：同一批的好照片照樣建單，下一輪照常執行', async () => {
    await driveUser();
    const broken = Buffer.from(HEIC);
    broken.write('free', broken.indexOf('ispe'), 'latin1');
    h.list.mockResolvedValue({ data: { files: [driveImage('bad'), driveImage('good')] } });
    serveImages((id) => (id === 'bad' ? broken : HEIC));
    expect(await runCron()).toMatchObject({ processed: 1, failed: 1 });
    expect(await runCron()).toMatchObject({ ok: true, users: 1 });
  });

  it('已從 Drive 刪掉的照片不能占住重試名額', async () => {
    const user = await driveUser();
    for (let i = 0; i < 12; i++) await failedFile(user.id, `x${i}`, ago(60 * 24 * 30));
    await failedFile(user.id, 'ok', ago(60 * 24 * 2));
    serveImages();
    const serve = h.get.getMockImplementation()!;
    h.get.mockImplementation(async (p: { fileId: string }) => {
      if (p.fileId === 'x0') return { data: { ...driveImage('x0'), trashed: true } };
      if (p.fileId === 'x1') throw httpError(500);
      if (p.fileId.startsWith('x')) throw httpError(404, 'notFound');
      return serve(p);
    });
    await runCron();
    await runCron();
    expect(await statusOf('ok')).toBe('processed');
    expect([await statusOf('x0'), await statusOf('x2')]).toEqual(['skipped', 'skipped']);
    // Google 暫時出錯的不能當成已刪除
    expect(await statusOf('x1')).toBe('failed');
  });

  it('一直失敗的照片愈試愈少，最多一天一次；不是照片的問題就照常 15 分鐘後重試', async () => {
    const user = await driveUser();
    await failedFile(user.id, '試過一次', ago(20), 1);
    await failedFile(user.id, '試了一陣子', ago(60), 5);
    await failedFile(user.id, '試了很久', ago(60 * 23), 90);
    await failedFile(user.id, '隔了一天', ago(60 * 25), 90);
    await failedFile(user.id, '額度用完', ago(20), 90, 'OCR_QUOTA_EXCEEDED');
    await prisma.driveFile.create({
      data: { id: '重啟時中斷', userId: user.id, fileName: 'a.heic', mimeType: 'image/heif', driveModifiedTime: LAST_SYNC, status: 'processing', processedAt: ago(20), attempts: 1 },
    });
    serveImages();
    await runCron();
    const done = await prisma.driveFile.findMany({ where: { status: 'processed' }, select: { id: true } });
    expect(done.map((d) => d.id).sort()).toEqual(['試過一次', '隔了一天', '額度用完', '重啟時中斷'].sort());
  });

  it('全站 AI 額度暫滿是正常節流，不算同步出錯', async () => {
    await driveUser();
    h.list.mockResolvedValue({ data: { files: [driveImage('p')] } });
    serveImages();
    h.vision.mockRejectedValue(new GeminiBudgetExceededError('global_rpm', '忙線'));
    expect(await runCron()).toMatchObject({ errors: 0, globalBudgetExhausted: true });
  });
});
