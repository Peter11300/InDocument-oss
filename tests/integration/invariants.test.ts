/**
 * 帳本不變量：用 fast-check 產生隨機操作序列，打真的 route handler 與真的 PostgreSQL，每步之後查 DB。
 *
 *   I1 已付金額 = 付款紀錄加總
 *   I2 0 ≤ 已付金額 ≤ 總額
 *   I3 已作廢 ⇒ 沒有付款紀錄、狀態 CANCELLED
 *   I4 已確認 ⇒ 總額 > 0、總額 = 由品項重算的總額
 *   I5 已捨棄 ⇒ 不是已確認
 *   I6 到期清單／月份／供應商／帳齡／儀表板的未付總額五者相等
 *
 * 操作兩兩並行送出，所以序列本身就包含交錯。
 */
import { vi } from 'vitest';

vi.mock('@/lib/auth.config', () => ({ authConfig: { providers: [], callbacks: {} } }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null), handlers: {}, signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/env', () => ({
  env: new Proxy({}, {
    get: (_t, k: string) => k === 'NODE_ENV' ? (process.env.NODE_ENV ?? 'test') : (process.env[k] ?? ''),
  }),
}));
vi.mock('@/lib/require-user', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: vi.fn(async () => (globalThis as { __testUser?: unknown }).__testUser),
  };
});
const mocks = vi.hoisted(() => ({ tryVisionExtract: vi.fn(), image: 0 }));
vi.mock('@/lib/storage-minio', () => ({
  uploadFile: vi.fn(async ({ userId }: { userId: string }) => {
    const fileHash = `hash-${++mocks.image}`;
    return { storageKey: `${userId}/${fileHash}.jpg`, fileSize: 1, fileHash };
  }),
}));
vi.mock('@/lib/drive/vision-pipeline', () => ({ tryVisionExtract: mocks.tryVisionExtract }));

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Decimal from 'decimal.js';
import { prisma } from '@/lib/prisma';
import { _clearRateLimitForTesting } from '@/lib/rate-limit';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { ingestReceiptImage } from '@/lib/receipts/ingest';
import { POST as CREATE_PO } from '@/app/api/purchase-orders/route';
import { PATCH as PATCH_PO } from '@/app/api/purchase-orders/[id]/route';
import { POST as VOID_PO } from '@/app/api/purchase-orders/[id]/void/route';
import { POST as PAY } from '@/app/api/payments/route';
import { POST as BATCH_PAY } from '@/app/api/payments/batch/route';
import { DELETE as DELETE_PAY } from '@/app/api/payments/[id]/route';
import { POST as CONFIRM } from '@/app/api/drafts/[id]/confirm/route';
import { POST as DISCARD } from '@/app/api/drafts/[id]/discard/route';
import { GET as PAYABLES } from '@/app/api/payables/route';
import { GET as DASHBOARD } from '@/app/api/dashboard/route';
import { PATCH as PATCH_SUPPLIER } from '@/app/api/suppliers/[id]/route';
import { call, createPurchaseOrder, createSupplier, createUser } from './helpers';

beforeEach(() => {
  _clearRateLimitForTesting();
  process.env.GEMINI_API_KEY = 'test-gemini-key-0123456789';
  mocks.tryVisionExtract.mockReset();
});

type Res = { status: number; body: any };
const key = () => randomUUID();
const pay = (purchaseOrderId: string, amount: string, clientRequestId = key()) =>
  call(PAY, { method: 'POST', body: { purchaseOrderId, amount, paidAt: '2026-12-10', clientRequestId } });
const batchPay = (id: string) =>
  call(BATCH_PAY, { method: 'POST', body: { items: [{ purchaseOrderId: id, clientRequestId: key() }], paidAt: '2026-12-10' } });
const voidPo = (id: string) =>
  call(VOID_PO, { method: 'POST', params: { id }, body: { voidedReason: 'x', confirmDeletePayments: true } });
const deletePay = (id: string) => call(DELETE_PAY, { method: 'DELETE', params: { id } });
const patchPo = (id: string, body: unknown) => call(PATCH_PO, { method: 'PATCH', params: { id }, body });

/** 回傳違反的不變量（空陣列 = 全部成立） */
async function ledgerViolations(userId: string): Promise<string[]> {
  const pos = await prisma.purchaseOrder.findMany({ where: { userId }, include: { payments: true, items: true } });
  const bad: string[] = [];
  for (const po of pos) {
    const tag = `${po.orderNumber}(${po.status})`;
    const paid = po.payments.reduce((a, p) => a.plus(p.amount.toString()), new Decimal(0));
    if (!paid.eq(po.paidAmount.toString())) bad.push(`I1 ${tag} paidAmount=${po.paidAmount} 付款合計=${paid}`);
    if (po.paidAmount.lt(0) || po.paidAmount.gt(po.total)) bad.push(`I2 ${tag}`);
    if (po.voidedAt && (po.payments.length > 0 || po.status !== 'CANCELLED')) bad.push(`I3 ${tag} 付款 ${po.payments.length} 筆`);
    if (po.discardedAt && po.status === 'CONFIRMED') bad.push(`I5 ${tag}`);
    if (po.status === 'CONFIRMED') {
      const t = computePurchaseOrderTotals({
        items: po.items.map((i) => ({ quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() })),
        taxRate: po.taxRate.toString(),
        taxIncluded: po.taxIncluded,
      });
      if (po.total.lte(0)) bad.push(`I4 ${tag} 總額 ${po.total}`);
      if (!po.total.eq(t.total)) bad.push(`I4 ${tag} 總額 ${po.total} ≠ 重算 ${t.total}`);
    }
  }
  return bad;
}

async function apViews() {
  const get = async (view: string) =>
    (await call(PAYABLES, { method: 'GET', path: `/api/payables?view=${view}` })).body.data;
  const sum = (xs: string[]) => xs.reduce((a, x) => a.plus(x), new Decimal(0)).toFixed(2);
  const [due, monthly, supplier, aging, dash] = [
    await get('due-list'), await get('monthly'), await get('by-supplier'), await get('aging'),
    (await call(DASHBOARD, { method: 'GET', path: '/api/dashboard' })).body.data,
  ];
  return {
    dueItems: sum(due.items.map((i: { remaining: string }) => i.remaining)),
    due: due.summary.unpaidTotal,
    monthly: sum(monthly.monthly.map((m: { amount: string }) => m.amount)),
    supplier: sum(supplier.suppliers.map((s: { remaining: string }) => s.remaining)),
    aging: sum(aging.aging.map((b: { amount: string }) => b.amount)),
    dashboard: dash.kpi.apTotal as string,
  };
}

describe('隨機操作序列（兩兩並行）維持帳本不變量', () => {
  const PO_COUNT = 3;
  const target = fc.nat(PO_COUNT - 1);
  const amount = fc.integer({ min: 0, max: 60_000 }).map((c) => (c / 100).toFixed(2));
  const op = fc.oneof(
    { weight: 4, arbitrary: fc.record({ t: fc.constant('pay' as const), po: target, amount }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('unpay' as const), po: target, nth: fc.nat(3) }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('batch' as const), po: target }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('void' as const), po: target }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('confirm' as const), po: target }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('discard' as const), po: target }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('edit' as const), po: target, price: fc.integer({ min: 0, max: 900 }), confirm: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('tax' as const), po: target, taxIncluded: fc.boolean() }) },
  );

  it('每一步之後 I1–I6 都成立，而且沒有任何操作回 500', async () => {
    // 不用 interruptAfterTimeLimit：它到時間就直接結束，還在寫資料庫的那一輪沒停，會跟下一條測試的 TRUNCATE 互鎖
    const stopAt = Date.now() + 60_000;
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(op, op), { minLength: 1, maxLength: 8 }), async (steps) => {
        if (Date.now() > stopAt) return;
        _clearRateLimitForTesting();
        const user = await createUser({ email: `${randomUUID()}@t.local` });
        const supplier = await createSupplier(user.id, { name: 'S' });
        const mk = (status: 'CONFIRMED' | 'PENDING_REVIEW' | 'DRAFT') =>
          prisma.purchaseOrder.create({
            data: {
              userId: user.id, supplierId: supplier.id, orderNumber: `${status}`, status,
              sourceType: status === 'PENDING_REVIEW' ? 'OCR' : 'MANUAL',
              orderDate: new Date('2026-12-01'), dueDate: new Date('2026-12-31'),
              subtotal: 500, taxAmount: 25, total: 525, taxRate: '0.05', taxIncluded: false,
              items: { create: [{ itemName: 'x', unit: '式', quantity: 1, unitPrice: 500, amount: 500 }] },
            },
          });
        const pos = [await mk('CONFIRMED'), await mk('PENDING_REVIEW'), await mk('DRAFT')];

        const run = async (o: typeof op extends fc.Arbitrary<infer T> ? T : never): Promise<Res> => {
          const id = pos[o.po].id;
          switch (o.t) {
            case 'pay': return pay(id, o.amount);
            case 'batch': return batchPay(id);
            case 'void': return voidPo(id);
            case 'confirm': return call(CONFIRM, { method: 'POST', params: { id } });
            case 'discard': return call(DISCARD, { method: 'POST', params: { id } });
            case 'tax': return patchPo(id, { taxIncluded: o.taxIncluded });
            case 'edit':
              return patchPo(id, {
                items: [{ itemName: 'x', unit: '式', quantity: '1', unitPrice: String(o.price) }],
                ...(o.confirm ? { confirmDraft: true } : {}),
              });
            case 'unpay': {
              const list = await prisma.payment.findMany({ where: { purchaseOrderId: id }, orderBy: { id: 'asc' } });
              const p = list[o.nth];
              return p ? deletePay(p.id) : { status: 404, body: null };
            }
          }
        };

        for (const [a, b] of steps) {
          const results = await Promise.all([run(a), run(b)]);
          for (const [i, r] of results.entries()) {
            expect({ op: [a, b][i], status: r.status, body: r.status >= 500 ? r.body : null }).toMatchObject({ body: null });
          }
          expect(await ledgerViolations(user.id)).toEqual([]);
        }
        const v = await apViews();
        expect([v.dueItems, v.monthly, v.supplier, v.aging]).toEqual([v.due, v.due, v.due, v.due]);
        expect(v.dashboard).toBe(new Decimal(v.due).toFixed(0));
      }),
      { numRuns: 40 },
    );
  }, 120_000);
});

describe('指定交錯：隨機序列不一定碰得到的競態，各跑多輪', () => {
  const ROUNDS = 12;
  async function confirmed(total = '1000.00') {
    const user = await createUser({ email: `${randomUUID()}@t.local` });
    const supplier = await createSupplier(user.id, { name: 'S' });
    return { user, po: await createPurchaseOrder(user.id, supplier.id, { total }) };
  }

  it('同時刪除兩筆付款：已付金額要扣兩筆', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { user, po } = await confirmed();
      const ids = [(await pay(po.id, '300')).body.data.id, (await pay(po.id, '200')).body.data.id, (await pay(po.id, '100')).body.data.id];
      await Promise.all(ids.map(deletePay));
      expect(await ledgerViolations(user.id).then((v) => v.filter((x) => x.startsWith('I1')))).toEqual([]);
    }
  });

  it('作廢與付款同時發生：作廢單上不可留下付款', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { user, po } = await confirmed();
      const rs = await Promise.all([pay(po.id, '300'), voidPo(po.id), pay(po.id, '200'), voidPo(po.id)]);
      expect(rs.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
      expect((await ledgerViolations(user.id)).filter((x) => /^I[123]/.test(x))).toEqual([]);
    }
  });

  it('同一個 clientRequestId 同時送五次：只記一筆，五次都成功', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const { po } = await confirmed();
      const k = key();
      const rs = await Promise.all(Array.from({ length: 5 }, () => pay(po.id, '100', k)));
      expect(rs.map((r) => r.status >= 300)).toEqual([false, false, false, false, false]);
      expect(await prisma.payment.count({ where: { purchaseOrderId: po.id } })).toBe(1);
    }
  });

  it('兩個人同時改手動草稿（一個改品項、一個改含稅）：總額要等於品項重算', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const user = await createUser({ email: `${randomUUID()}@t.local` });
      const s = await createSupplier(user.id, { name: 'S' });
      const { id } = (await call(CREATE_PO, {
        method: 'POST',
        body: { supplierId: s.id, orderDate: '2026-12-01', asDraft: true, items: [{ itemName: 'a', unit: '式', quantity: '1', unitPrice: '100' }] },
      })).body.data;
      await Promise.all([
        patchPo(id, { items: [{ itemName: 'b', unit: '式', quantity: '3', unitPrice: '70' }] }),
        patchPo(id, { taxIncluded: true }),
      ]);
      await patchPo(id, { confirmDraft: true });
      expect(await ledgerViolations(user.id)).toEqual([]);
    }
  });
});

describe('邊界反例', () => {
  async function base() {
    const user = await createUser({ email: `${randomUUID()}@t.local` });
    return { user, supplier: await createSupplier(user.id, { name: 'S' }) };
  }
  const body = (supplierId: string, extra: object = {}) => ({
    supplierId, orderDate: '2026-12-01', taxRate: '0', items: [{ itemName: 'a', unit: '式', quantity: '1', unitPrice: '100' }], ...extra,
  });
  const create = (b: object) => call(CREATE_PO, { method: 'POST', body: b });

  it('付款超過總額 0.01 元 → 400，不是 500', async () => {
    const { supplier } = await base();
    const { id } = (await create(body(supplier.id))).body.data;
    expect((await pay(id, '100.01')).status).toBe(400);
    expect((await pay(id, '100.00')).status).toBe(201);
  });

  it('0 元付款不可建立紀錄', async () => {
    const { supplier } = await base();
    const { id } = (await create(body(supplier.id))).body.data;
    expect((await pay(id, '0')).status).toBe(400);
  });

  it('建單時的初始付款超過總額 → 400，且沒有留下半張單', async () => {
    const { user, supplier } = await base();
    const r = await create(body(supplier.id, { initialPayments: [{ amount: '101', paidAt: '2026-12-01', clientRequestId: key() }] }));
    expect(r.status).toBe(400);
    expect(await prisma.purchaseOrder.count({ where: { userId: user.id } })).toBe(0);
  });

  it('作廢後用同一個發票號碼重建（使用手冊的正式流程）→ 成功；還沒作廢就重複 → 409', async () => {
    const { supplier } = await base();
    const first = await create(body(supplier.id, { invoiceNumber: 'AB12345678' }));
    expect((await create(body(supplier.id, { invoiceNumber: 'AB12345678' }))).status).toBe(409);
    await voidPo(first.body.data.id);
    expect((await create(body(supplier.id, { invoiceNumber: 'AB12345678' }))).status).toBe(201);
  });

  it('供應商名稱只有空白 → 400，不可建出空名供應商', async () => {
    await base();
    const { supplierId: _drop, ...rest } = body('x');
    expect((await create({ ...rest, supplierName: '   ' })).status).toBe(400);
  });

  it('供應商欄位清空後要真的清掉（表單送空字串）', async () => {
    const { supplier } = await base();
    const patch = (b: object) => call(PATCH_SUPPLIER, { method: 'PATCH', params: { id: supplier.id }, body: b });
    await patch({ phone: '02-12345678', category: 'MEAT', email: 'a@b.com' });
    const r = await patch({ phone: '', category: '', email: '' });
    expect(r.body.data).toMatchObject({ phone: null, category: null, email: null });
    expect((await patch({ notes: 'x' })).body.data.paymentTermType).toBe('CASH');
  });
});

describe('辨識建立的草稿：確認不可改變使用者看到的總額', () => {
  const IMAGE = readFileSync(path.join(__dirname, '../fixtures/einvoices/sample-b2c-synthetic.png'));
  const vision = (r: object, fields: object = {}) => ({
    source: 'vision',
    geminiResult: { supplierName: '大成肉品', supplierTaxId: null, confidence: 0.9, ...r },
    einvoiceFields: {
      invoiceNumber: null, invoiceDate: null, invoiceRandomCode: null, confidenceLevel: 'high',
      confidenceReasons: [], documentType: 'EINVOICE_B2C', sellerTaxIdValid: true, ...fields,
    },
    rawResponse: '{}',
  });
  const ingest = async (userId: string) => {
    const r = await ingestReceiptImage({ userId, buffer: IMAGE, fileName: 'r.jpg' });
    if (!r.ok) throw new Error(r.code);
    return prisma.purchaseOrder.findUniqueOrThrow({ where: { id: r.purchaseOrderId }, include: { items: true } });
  };
  const confirm = async (id: string) => call(CONFIRM, { method: 'POST', params: { id } });

  it('任意品項／稅額／總額：草稿總額 = 確認後總額；票面自洽時 = 票面總額', async () => {
    const item = fc.record({
      itemName: fc.constant('x'), unit: fc.constant(''),
      quantity: fc.integer({ min: 1, max: 20_000 }).map((q) => q / 1000),
      unitPrice: fc.integer({ min: 1, max: 300_000 }).map((p) => p / 100),
    });
    // 票面金額用 Decimal 算，稅只進位一次：989.4965 是 989 元。先進位到分再進位到元會變 990，約每 800 組誤判一次
    const cents = (n: Decimal) => n.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    await fc.assert(
      fc.asyncProperty(fc.array(item, { minLength: 1, maxLength: 5 }), fc.constantFrom('含稅', '外加', '免稅', '亂'), fc.nat(5000), async (items, kind, noise) => {
        const sum = items.reduce((a, i) => a.plus(cents(new Decimal(i.quantity).times(i.unitPrice))), new Decimal(0));
        const tax = sum.times(0.05).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        const face = {
          含稅: { total: sum.toNumber(), taxAmount: null },
          外加: { total: sum.plus(tax).toNumber(), taxAmount: tax.toNumber() },
          免稅: { total: sum.toNumber(), taxAmount: 0 },
          亂: { total: noise, taxAmount: noise / 7 },
        }[kind]!;
        mocks.tryVisionExtract.mockResolvedValue(vision({ items, ...face }));
        const user = await createUser({ email: `${randomUUID()}@t.local` });
        const draft = await ingest(user.id);
        const r = await confirm(draft.id);
        if (Number(draft.total) === 0) {
          expect(r.status).toBe(400);
          return;
        }
        expect(r.body.data.total).toBe(draft.total.toFixed(2));
        if (kind !== '亂') expect(draft.total.toNumber()).toBe(face.total);
        expect(await ledgerViolations(user.id)).toEqual([]);
      }),
      {
        numRuns: 25,
        // 失敗就直接印出反例。縮小反例要一直重跑資料庫，會拖到逾時：看不到反例，還連累後面的測試
        endOnFailure: true,
        examples: [[[{ itemName: 'x', unit: '', quantity: 11.857, unitPrice: 1669.05 }], '外加', 0]],
      },
    );
  }, 120_000);

  it.each([
    ['數量誤讀（10 讀成 1），金額欄是對的', { quantity: 1, unitPrice: 50, amount: 500 }, 525, '525.00', 'high'],
    ['單價超過 2 位小數，進位後會放大', { quantity: 1000, unitPrice: 0.125, amount: 125 }, 125, '125.00', 'high'],
    ['品項與票面總額對不起來 → 不可一鍵確認', { quantity: 1, unitPrice: 50, amount: 50 }, 900, null, 'medium'],
  ])('%s', async (_n, line, total, expected, level) => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [{ itemName: 'x', ...line }], total }));
    const draft = await ingest((await createUser()).id);
    if (expected) expect(draft.total.toFixed(2)).toBe(expected);
    expect(draft.confidenceLevel).toBe(level);
  });

  it('辨識草稿的品項原樣送回編輯表單也存得了（沒有單位、品名過長）', async () => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [{ itemName: '長'.repeat(150), unit: '', quantity: 2, unitPrice: 30 }], total: 60 }));
    const draft = await ingest((await createUser()).id);
    const items = draft.items.map((i) => ({ itemName: i.itemName, unit: i.unit, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }));
    expect((await patchPo(draft.id, { items })).status).toBe(200);
  });

  it('數量與單價都離譜地大：照樣存成 0 元草稿，照片不可遺失', async () => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [{ itemName: 'x', quantity: 9e8, unitPrice: 9e8 }], total: 1 }));
    expect((await ingest((await createUser()).id)).total.toFixed(2)).toBe('0.00');
  });

  it('誤按捨棄後重傳同一個檔案 → 重新建單；沒捨棄 → 仍視為重複', async () => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [{ itemName: 'x', quantity: 1, unitPrice: 100 }], total: 100 }));
    const user = await createUser();
    const draft = await ingest(user.id);
    // 測試的上傳 mock 每次給新 hash；改成與實際相同：同內容 = 同 hash、同 storageKey
    const { createHash } = await import('node:crypto');
    const { preprocessImage } = await import('@/lib/extract/image-preprocess');
    const fileHash = createHash('sha256').update((await preprocessImage(IMAGE)).buffer).digest('hex');
    const storageKey = `${user.id}/${fileHash}.jpg`;
    await prisma.attachment.updateMany({ where: { purchaseOrderId: draft.id }, data: { fileHash, storageKey } });
    const { uploadFile } = await import('@/lib/storage-minio');
    vi.mocked(uploadFile).mockResolvedValue({ fileHash, storageKey, fileSize: 1 } as never);
    expect(await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' })).toMatchObject({ ok: false, code: 'DUPLICATE_RECEIPT' });
    await call(DISCARD, { method: 'POST', params: { id: draft.id } });
    expect((await ingest(user.id)).id).not.toBe(draft.id);
    vi.mocked(uploadFile).mockImplementation((async ({ userId }: { userId: string }) => {
      const hash = `hash-${++mocks.image}`;
      return { storageKey: `${userId}/${hash}.jpg`, fileSize: 1, fileHash: hash };
    }) as never);
  });

  it('二聯式發票沒有明細只有總額：總額不可變成 0', async () => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [], total: 280, taxAmount: null }));
    const user = await createUser();
    const draft = await ingest(user.id);
    expect(draft.total.toFixed(2)).toBe('280.00');
    expect((await confirm(draft.id)).body.data.total).toBe('280.00');
  });

  it('0 元草稿不可確認（會被當成已付清，從應付帳款消失）', async () => {
    mocks.tryVisionExtract.mockResolvedValue(vision({ items: [], total: null }));
    const user = await createUser();
    const draft = await ingest(user.id);
    const r = await confirm(draft.id);
    expect([r.status, r.body.error?.code]).toEqual([400, 'ZERO_TOTAL']);
    const viaEdit = await patchPo(draft.id, { confirmDraft: true });
    expect(viaEdit.body.error?.code).toBe('ZERO_TOTAL');
  });

  it('捨棄後重拍同一張發票 → 可以重新建單；沒捨棄 → 擋下', async () => {
    const face = vision({ items: [{ itemName: 'x', quantity: 1, unitPrice: 100 }], total: 100 }, { invoiceNumber: 'AB12345678' });
    mocks.tryVisionExtract.mockResolvedValue(face);
    const user = await createUser();
    const draft = await ingest(user.id);
    await prisma.attachment.updateMany({ data: { fileHash: 'other-photo' } }); // 重拍 = 不同檔案
    expect(await ingestReceiptImage({ userId: user.id, buffer: IMAGE, fileName: 'r.jpg' })).toMatchObject({ ok: false, code: 'DUPLICATE_INVOICE' });
    expect((await call(DISCARD, { method: 'POST', params: { id: draft.id } })).status).toBe(200);
    expect((await ingest(user.id)).invoiceNumber).toBe('AB12345678');
  });

  it('名稱相近但統編不同，是兩家公司：不可把帳記到別家', async () => {
    const user = await createUser();
    const other = await createSupplier(user.id, { name: '大明蔬果行', taxId: '04595257' });
    mocks.tryVisionExtract.mockResolvedValue(
      vision({ supplierName: '大成蔬果行', supplierTaxId: '22099131', items: [{ itemName: 'x', quantity: 1, unitPrice: 1 }], total: 1 }),
    );
    expect((await ingest(user.id)).supplierId).not.toBe(other.id);
  });
});
