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
      const u = (globalThis as any).__testUser;
      if (!u) throw new UnauthorizedError('No test user');
      return u;
    }),
  };
});

// GET / PATCH /api/purchase-orders/[id]
// POST /api/purchase-orders/[id]/void
//
import { describe, it, expect } from 'vitest';
import { GET, PATCH } from '@/app/api/purchase-orders/[id]/route';
import { POST as VOID } from '@/app/api/purchase-orders/[id]/void/route';
import { prisma } from '@/lib/prisma';
import { call, createPurchaseOrder, createSupplier, createUser, setTestUser } from './helpers';

describe('GET /api/purchase-orders/[id]', () => {
  it('happy path：含 items / payments / supplier', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id, { name: '測試廠商' });
    const po = await createPurchaseOrder(user.id, supplier.id);

    const res = await call(GET, { method: 'GET', params: { id: po.id } });

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(po.id);
    expect(res.body.data.supplier.name).toBe('測試廠商');
    expect(Array.isArray(res.body.data.items)).toBe(true);
  });

  it('跨租戶：B 找不到 A 的 PO（404 not 403）', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const supplierA = await createSupplier(userA.id);
    const poA = await createPurchaseOrder(userA.id, supplierA.id);

    const userB = await createUser({ email: 'b@x.com' });
    setTestUser(userB);

    const res = await call(GET, { method: 'GET', params: { id: poA.id } });
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/purchase-orders/[id]', () => {
  it('CONFIRMED：可改 dueDate / notes / invoiceNumber / paymentTermType', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id);

    const res = await call(PATCH, {
      method: 'PATCH',
      body: {
        notes: '修改後備註',
        dueDate: '2026-06-30',
        invoiceNumber: 'AB-99999999',
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 60,
      },
      params: { id: po.id },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.updated).toBe(true);
    expect(res.body.data.diff.after).toMatchObject({
      notes: '修改後備註',
      dueDate: '2026-06-30',
      paymentTermType: 'NET_DAYS',
    });

    // 寫了 AuditLog
    const audits = await prisma.auditLog.findMany({
      where: { entityType: 'PurchaseOrder', userId: user.id },
    });
    expect(audits.some((a) => a.action === 'PURCHASE_ORDER_UPDATED')).toBe(true);
  });

  it('CONFIRMED：嘗試改 supplier → IMMUTABLE_FIELD', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { status: 'CONFIRMED' });

    const res = await call(PATCH, {
      method: 'PATCH',
      body: { supplierName: '不准改的廠商' },
      params: { id: po.id },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IMMUTABLE_FIELD');
  });

  it('DRAFT：可改 items + 重算 total', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { status: 'DRAFT' });

    const res = await call(PATCH, {
      method: 'PATCH',
      body: {
        items: [
          { itemName: '新品 A', unit: '式', quantity: '2', unitPrice: '500' },
          { itemName: '新品 B', unit: '式', quantity: '1', unitPrice: '300' },
        ],
        taxRate: '0',
        taxIncluded: false,
      },
      params: { id: po.id },
    });

    expect(res.status).toBe(200);
    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.total.toString()).toBe('1300');
  });

  it('DRAFT + confirmDraft → 升級為 CONFIRMED', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { status: 'DRAFT' });

    const res = await call(PATCH, {
      method: 'PATCH',
      body: { confirmDraft: true },
      params: { id: po.id },
    });

    expect(res.status).toBe(200);
    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.status).toBe('CONFIRMED');
  });

  it('已作廢的 PO → VOIDED 不可改', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { voidedAt: new Date() });

    const res = await call(PATCH, {
      method: 'PATCH',
      body: { notes: '試圖修改' },
      params: { id: po.id },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VOIDED');
  });
});

describe('POST /api/purchase-orders/[id]/void', () => {
  it('沒 payment 直接作廢成功', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id);

    const res = await call(VOID, {
      method: 'POST',
      body: { voidedReason: '測試作廢' },
      params: { id: po.id },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.deletedPayments).toBe(0);

    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.voidedAt).not.toBeNull();
    expect(reloaded.status).toBe('CANCELLED');
  });

  it('有 payment 但沒帶 confirmDeletePayments → 409 HAS_PAYMENTS', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { paidAmount: '300' });
    await prisma.payment.create({
      data: {
        userId: user.id,
        purchaseOrderId: po.id,
        amount: '300',
        paidAt: new Date(),
        clientRequestId: crypto.randomUUID(),
      },
    });

    const res = await call(VOID, {
      method: 'POST',
      body: { voidedReason: '測試' },
      params: { id: po.id },
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_PAYMENTS');
    expect(res.body.error.details.paymentCount).toBe(1);

    // PO 沒被作廢（rollback）
    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.voidedAt).toBeNull();
  });

  it('有 payment + confirmDeletePayments=true → 同步刪除 + paidAmount 歸零', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { paidAmount: '300' });
    await prisma.payment.create({
      data: {
        userId: user.id,
        purchaseOrderId: po.id,
        amount: '300',
        paidAt: new Date(),
        clientRequestId: crypto.randomUUID(),
      },
    });

    const res = await call(VOID, {
      method: 'POST',
      body: { voidedReason: '測試確認刪除', confirmDeletePayments: true },
      params: { id: po.id },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.deletedPayments).toBe(1);

    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.paidAmount.toString()).toBe('0');
    expect(reloaded.voidedAt).not.toBeNull();

    const remaining = await prisma.payment.findMany({ where: { purchaseOrderId: po.id } });
    expect(remaining).toHaveLength(0);

    // 兩種 audit 都寫了
    const audits = await prisma.auditLog.findMany({ where: { userId: user.id } });
    expect(audits.some((a) => a.action === 'PAYMENT_DELETED')).toBe(true);
    expect(audits.some((a) => a.action === 'PURCHASE_ORDER_VOIDED')).toBe(true);
  });

  it('已作廢的 PO 不可重複作廢', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { voidedAt: new Date() });

    const res = await call(VOID, {
      method: 'POST',
      body: { voidedReason: '再廢一次' },
      params: { id: po.id },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ALREADY_VOIDED');
  });
});
