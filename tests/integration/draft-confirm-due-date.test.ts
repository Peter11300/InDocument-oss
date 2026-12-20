/**
 * 草稿確認的兩個既有 bug：
 *   1. OCR / Drive 建的草稿 dueDate = orderDate，三條確認路徑都不依付款條件重算
 *      → 月結供應商的單一確認就變「今天到期」。
 *   2. 確認與捨棄都是「先讀再無條件 update」→ 並發時可能「已確認又已捨棄」，帳款從看板消失。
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
  class UnauthorizedError extends Error { constructor(m = 'Unauthorized') { super(m); this.name = 'UnauthorizedError'; } }
  return {
    UnauthorizedError,
    requireUser: vi.fn(async () => {
      const u = (globalThis as { __testUser?: unknown }).__testUser as { id: string; email?: string; name?: string } | undefined;
      if (!u) throw new UnauthorizedError('No test user');
      return u;
    }),
  };
});

import { describe, it, expect } from 'vitest';
import { Prisma, type PaymentTermType } from '@prisma/client';
import { POST as CONFIRM } from '@/app/api/drafts/[id]/confirm/route';
import { POST as DISCARD } from '@/app/api/drafts/[id]/discard/route';
import { POST as BATCH_CONFIRM } from '@/app/api/drafts/batch-confirm/route';
import { PATCH } from '@/app/api/purchase-orders/[id]/route';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '@/lib/prisma';
import { call, createSupplier, createUser } from './helpers';

const ORDER_DATE = new Date('2026-12-01T12:00:00Z');
const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** 模擬 OCR 直傳建出的草稿：dueDate = orderDate、PO 本身不帶付款條件快照 */
async function createOcrDraft(userId: string, supplierId: string) {
  return prisma.purchaseOrder.create({
    data: {
      userId,
      supplierId,
      orderNumber: `OCR-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderDate: ORDER_DATE,
      dueDate: ORDER_DATE,
      status: 'PENDING_REVIEW',
      sourceType: 'OCR',
      subtotal: '1000',
      taxAmount: '0',
      total: '1000',
      taxRate: '0.05',
      taxIncluded: false,
      items: {
        create: [{ itemName: '豬肉', unit: 'kg', quantity: '10', unitPrice: '100', amount: '1000' }],
      },
    },
  });
}

async function setup(term: { paymentTermType: PaymentTermType; paymentTermDays: number }) {
  const user = await createUser();
  const supplier = await createSupplier(user.id, { name: '大成肉品', ...term });
  const po = await createOcrDraft(user.id, supplier.id);
  return { user, supplier, po };
}

const reload = (id: string) => prisma.purchaseOrder.findUniqueOrThrow({ where: { id } });

describe('確認草稿時依付款條件計算到期日', () => {
  it('單張確認：NET_DAYS 30 → 到期日 = 進貨日 + 30 天', async () => {
    const { po } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(200);
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-31');
  });

  it('批次確認：EOM_NET_DAYS 10 → 到期日 = 當月底 + 10 天', async () => {
    const { po } = await setup({ paymentTermType: 'EOM_NET_DAYS', paymentTermDays: 10 });
    const res = await call(BATCH_CONFIRM, { method: 'POST', body: { ids: [po.id] } });
    expect(res.status).toBe(200);
    expect(res.body.data.confirmed).toBe(1);
    expect(iso((await reload(po.id)).dueDate)).toBe('2027-01-10');
  });

  it('編輯頁確認（PATCH confirmDraft）且沒改到期日 → 依付款條件重算', async () => {
    const { po } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    const res = await call(PATCH, {
      method: 'PATCH',
      params: { id: po.id },
      body: { dueDate: '2026-12-01', confirmDraft: true },
    });
    expect(res.status).toBe(200);
    const after = await reload(po.id);
    expect(after.status).toBe('CONFIRMED');
    expect(iso(after.dueDate)).toBe('2026-12-31');
  });

  it('使用者手動設的到期日，確認時保留', async () => {
    const { po } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    const patched = await call(PATCH, {
      method: 'PATCH',
      params: { id: po.id },
      body: { dueDate: '2026-12-20' },
    });
    expect(patched.status).toBe(200);
    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(200);
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-20');
  });

  it('PO 自己的付款條件覆寫優先於供應商', async () => {
    const { po } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: { paymentTermType: 'NET_DAYS', paymentTermDays: 7 },
    });
    await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-08');
  });

  it('CUSTOM 條件算不出日期 → 保留原到期日，不報錯', async () => {
    const { po } = await setup({ paymentTermType: 'CUSTOM', paymentTermDays: 0 });
    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(200);
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-01');
  });
});

describe('確認與捨棄的並發', () => {
  it('同時確認與捨棄：只有一個成功，不會同時是已確認又已捨棄', async () => {
    const { user, supplier } = await setup({ paymentTermType: 'CASH', paymentTermDays: 0 });
    // 時序不固定：多跑幾輪、兩種先後順序都試，提高重現競態的機率
    for (let round = 0; round < 10; round++) {
      const po = await createOcrDraft(user.id, supplier.id);
      const confirm = () => call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
      const discard = () => call(DISCARD, { method: 'POST', params: { id: po.id }, body: {} });
      const results = round % 2 === 0
        ? await Promise.all([confirm(), discard()])
        : await Promise.all([discard(), confirm()]);
      const after = await reload(po.id);
      expect(
        { round, bothApplied: after.status === 'CONFIRMED' && after.discardedAt !== null },
      ).toEqual({ round, bothApplied: false });
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    }
  });

  it('同一張草稿同時確認兩次：只有一次成功', async () => {
    const { po } = await setup({ paymentTermType: 'CASH', paymentTermDays: 0 });
    const results = await Promise.all([
      call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} }),
      call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });
});

describe('到期日是否為手動設定：由表單明講，不靠推測', () => {
  it('勾「自動」存檔（dueDateManual=false）→ 之後供應商改條件，確認時依新條件重算', async () => {
    const { po, supplier } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    await call(PATCH, {
      method: 'PATCH',
      params: { id: po.id },
      body: { dueDate: '2026-12-31', dueDateManual: false },
    });
    await prisma.supplier.update({ where: { id: supplier.id }, data: { paymentTermDays: 10 } });
    await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-11');
  });

  it('取消「自動」、刻意保留原到期日、只改進貨日（dueDateManual=true）→ 確認時保留', async () => {
    const { po } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    await call(PATCH, {
      method: 'PATCH',
      params: { id: po.id },
      body: { orderDate: '2026-12-05', dueDate: '2026-12-01', dueDateManual: true },
    });
    await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(iso((await reload(po.id)).dueDate)).toBe('2026-12-01');
  });

  it('同一個 PATCH 換供應商並確認 → 依新供應商的條件', async () => {
    const { po, user } = await setup({ paymentTermType: 'CASH', paymentTermDays: 0 });
    const other = await createSupplier(user.id, {
      name: '月結菜商',
      paymentTermType: 'EOM_NET_DAYS',
      paymentTermDays: 5,
    });
    const res = await call(PATCH, {
      method: 'PATCH',
      params: { id: po.id },
      body: { supplierId: other.id, confirmDraft: true },
    });
    expect(res.status).toBe(200);
    expect(iso((await reload(po.id)).dueDate)).toBe('2027-01-05');
  });
});

describe('編輯與確認同時發生', () => {
  it('確認的總額一定等於確認當下的品項加總', async () => {
    const { user, supplier } = await setup({ paymentTermType: 'CASH', paymentTermDays: 0 });
    for (let round = 0; round < 40; round++) {
      const po = await createOcrDraft(user.id, supplier.id);
      const edit = () =>
        call(PATCH, {
          method: 'PATCH',
          params: { id: po.id },
          body: { items: [{ itemName: '牛肉', unit: 'kg', quantity: '3', unitPrice: '500' }] },
        });
      const confirm = () => call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
      if (round % 2 === 0) await Promise.all([edit(), confirm()]);
      else await Promise.all([confirm(), edit()]);

      const after = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: po.id },
        include: { items: true },
      });
      const itemsSum = after.items.reduce((s, it) => s + Number(it.amount), 0);
      expect({ round, total: Number(after.subtotal) }).toEqual({ round, total: itemsSum });

      // 確認之後，草稿編輯不可再改動品項：最終總額 = 確認當下記在稽核紀錄的總額
      const logs = await prisma.auditLog.findMany({ where: { entityId: po.id } });
      const confirmLog = logs.find(
        (l) => (l.diff as { after?: { status?: string } } | null)?.after?.status === 'CONFIRMED',
      );
      if (after.status === 'CONFIRMED' && confirmLog) {
        const confirmedTotal = Number((confirmLog.diff as { after: { total: string } }).after.total);
        expect({ round, total: Number(after.total) }).toEqual({ round, total: confirmedTotal });
      }
    }
  });
});

describe('migration 回填：部署前手動改過到期日的草稿', () => {
  it('到期日 ≠ 進貨日的待確認草稿標為手動；其餘不動', async () => {
    const { user, supplier } = await setup({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
    const edited = await createOcrDraft(user.id, supplier.id);
    await prisma.purchaseOrder.update({
      where: { id: edited.id },
      data: { dueDate: new Date('2027-01-15T12:00:00Z'), dueDateManual: false },
    });
    const untouched = await createOcrDraft(user.id, supplier.id);

    const sql = readFileSync(
      path.join(__dirname, '../../prisma/migrations/20261219000001_backfill_due_date_manual/migration.sql'),
      'utf8',
    );
    // 檔案內容是 repo 內的 migration（可信），用 Prisma.raw 原樣執行
    await prisma.$executeRaw(Prisma.raw(sql));

    expect((await reload(edited.id)).dueDateManual).toBe(true);
    expect((await reload(untouched.id)).dueDateManual).toBe(false);
    await call(CONFIRM, { method: 'POST', params: { id: edited.id }, body: {} });
    expect(iso((await reload(edited.id)).dueDate)).toBe('2027-01-15');
  });
});
