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
import { POST as CONFIRM } from '@/app/api/drafts/[id]/confirm/route';
import { POST as DISCARD } from '@/app/api/drafts/[id]/discard/route';
import { POST as BATCH_CONFIRM } from '@/app/api/drafts/batch-confirm/route';
import { prisma } from '@/lib/prisma';
import { call, createSupplier, createUser } from './helpers';

const PLACEHOLDER = '（OCR 待確認廠商）';

async function createDraftPo(
  userId: string,
  supplierId: string,
  override: { items?: Array<{ name: string; qty: string; price: string }> } = {},
) {
  const items = override.items ?? [{ name: '豬肉', qty: '50', price: '168' }];
  const subtotal = items.reduce((s, it) => s + Number(it.qty) * Number(it.price), 0);
  return prisma.purchaseOrder.create({
    data: {
      userId,
      supplierId,
      orderNumber: `DRAFT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderDate: new Date(),
      dueDate: new Date(),
      status: 'PENDING_REVIEW',
      sourceType: 'DRIVE_AUTO',
      driveFileId: `gd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      subtotal: subtotal.toString(),
      taxAmount: '0',
      total: subtotal.toString(),
      taxRate: '0.05',
      taxIncluded: false,
      items: {
        create: items.map((it, i) => ({
          itemName: it.name,
          unit: 'kg',
          quantity: it.qty,
          unitPrice: it.price,
          amount: (Number(it.qty) * Number(it.price)).toString(),
          itemCode: `IT-${i + 1}`,
        })),
      },
    },
  });
}

describe('POST /api/drafts/[id]/confirm', () => {
  it('happy path：PENDING_REVIEW → CONFIRMED + server 重算 totals', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id, { name: '大成肉品' });
    const po = await createDraftPo(user.id, supplier.id);

    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CONFIRMED');

    const reloaded = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    expect(reloaded?.status).toBe('CONFIRMED');
  });

  it('placeholder supplier 不能 confirm', async () => {
    const user = await createUser();
    const placeholder = await createSupplier(user.id, { name: PLACEHOLDER });
    const po = await createDraftPo(user.id, placeholder.id);

    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SUPPLIER_NOT_SET');
  });

  it('CONFIRMED 不能再 confirm', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createDraftPo(user.id, supplier.id);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'CONFIRMED' } });

    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NOT_PENDING_REVIEW');
  });

  it('discardedAt 不為 null 不能 confirm', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createDraftPo(user.id, supplier.id);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { discardedAt: new Date() } });

    const res = await call(CONFIRM, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ALREADY_DISCARDED');
  });

  it('跨租戶：B 不能 confirm A 的 draft', async () => {
    const userA = await createUser();
    const supplierA = await createSupplier(userA.id);
    const poA = await createDraftPo(userA.id, supplierA.id);

    await createUser({ email: 'b@x.com' }); // 切到 user B
    const res = await call(CONFIRM, { method: 'POST', params: { id: poA.id }, body: {} });

    expect(res.status).toBe(404);
  });
});

describe('POST /api/drafts/[id]/discard', () => {
  it('soft delete：discardedAt 寫入', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createDraftPo(user.id, supplier.id);

    const res = await call(DISCARD, { method: 'POST', params: { id: po.id }, body: {} });

    expect(res.status).toBe(200);
    const reloaded = await prisma.purchaseOrder.findUnique({ where: { id: po.id } });
    expect(reloaded?.discardedAt).not.toBeNull();
    expect(reloaded?.status).toBe('PENDING_REVIEW'); // 不改 status
  });

  it('MANUAL DRAFT 不能 discard（防誤刪手動建立的）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await prisma.purchaseOrder.create({
      data: {
        userId: user.id, supplierId: supplier.id,
        orderNumber: `M-${Date.now()}`, orderDate: new Date(), dueDate: new Date(),
        status: 'DRAFT', sourceType: 'MANUAL',
        subtotal: '100', taxAmount: '0', total: '100', taxRate: '0.05', taxIncluded: false,
      },
    });

    const res = await call(DISCARD, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NOT_DISCARDABLE');
  });

  it('已 discardedAt 再 discard 拒絕', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createDraftPo(user.id, supplier.id);
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { discardedAt: new Date() } });

    const res = await call(DISCARD, { method: 'POST', params: { id: po.id }, body: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ALREADY_DISCARDED');
  });
});

describe('POST /api/drafts/batch-confirm', () => {
  it('全部成功', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po1 = await createDraftPo(user.id, supplier.id);
    const po2 = await createDraftPo(user.id, supplier.id);

    const res = await call(BATCH_CONFIRM, {
      method: 'POST',
      body: { ids: [po1.id, po2.id] },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.confirmed).toBe(2);
    expect(res.body.data.failed).toBe(0);
  });

  it('placeholder supplier 的 draft 失敗，其他成功（單筆獨立）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const placeholder = await createSupplier(user.id, { name: PLACEHOLDER });
    const ok1 = await createDraftPo(user.id, supplier.id);
    const fail1 = await createDraftPo(user.id, placeholder.id);

    const res = await call(BATCH_CONFIRM, {
      method: 'POST',
      body: { ids: [ok1.id, fail1.id] },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.confirmed).toBe(1);
    expect(res.body.data.failed).toBe(1);
    const failItem = res.body.data.results.find((r: { id: string }) => r.id === fail1.id);
    expect(failItem.error).toBe('SUPPLIER_NOT_SET');
  });

  it('上限 50 筆', async () => {
    const user = await createUser();
    await createSupplier(user.id);
    const ids = Array.from({ length: 51 }).map((_, i) => `fake-${i}`);

    const res = await call(BATCH_CONFIRM, { method: 'POST', body: { ids } });
    expect(res.status).toBe(400); // Zod max(50) 拒
  });

  it('id 不存在 → NOT_FOUND_OR_NOT_DRAFT', async () => {
    const user = await createUser();
    await createSupplier(user.id);

    const res = await call(BATCH_CONFIRM, {
      method: 'POST',
      body: { ids: ['nonexistent'] },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.failed).toBe(1);
    expect(res.body.data.results[0].error).toBe('NOT_FOUND_OR_NOT_PENDING');
  });
});
