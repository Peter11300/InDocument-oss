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

// POST /api/payments/batch — 批次過帳
//
import { describe, it, expect } from 'vitest';
import { POST } from '@/app/api/payments/batch/route';
import { prisma } from '@/lib/prisma';
import {
  call,
  createPurchaseOrder,
  createSupplier,
  createUser,
  setTestUser,
} from './helpers';

describe('POST /api/payments/batch', () => {
  it('happy path：3 張 PO 一鍵全付清', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po1 = await createPurchaseOrder(user.id, supplier.id, { total: '500' });
    const po2 = await createPurchaseOrder(user.id, supplier.id, { total: '300' });
    const po3 = await createPurchaseOrder(user.id, supplier.id, { total: '200' });

    const res = await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        paymentMethod: '銀行轉帳',
        items: [
          { purchaseOrderId: po1.id, clientRequestId: crypto.randomUUID() },
          { purchaseOrderId: po2.id, clientRequestId: crypto.randomUUID() },
          { purchaseOrderId: po3.id, clientRequestId: crypto.randomUUID() },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.count).toBe(3);

    for (const id of [po1.id, po2.id, po3.id]) {
      const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id } });
      expect(reloaded.paidAmount.toString()).toBe(reloaded.total.toString());
    }
  });

  it('已付清的 PO 自動跳過（remaining <= 0）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const paidPo = await createPurchaseOrder(user.id, supplier.id, {
      total: '500',
      paidAmount: '500',
    });
    const openPo = await createPurchaseOrder(user.id, supplier.id, { total: '300' });

    const res = await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        items: [
          { purchaseOrderId: paidPo.id, clientRequestId: crypto.randomUUID() },
          { purchaseOrderId: openPo.id, clientRequestId: crypto.randomUUID() },
        ],
      },
    });

    expect(res.status).toBe(200);
    // 只有 1 個被建（paid 那個跳過）
    expect(res.body.data.count).toBe(1);
  });

  it('PO_VOIDED：批次中有作廢 PO 整批 rollback', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const okPo = await createPurchaseOrder(user.id, supplier.id, { total: '500' });
    const voidedPo = await createPurchaseOrder(user.id, supplier.id, {
      total: '300',
      voidedAt: new Date(),
    });

    const res = await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        items: [
          { purchaseOrderId: okPo.id, clientRequestId: crypto.randomUUID() },
          { purchaseOrderId: voidedPo.id, clientRequestId: crypto.randomUUID() },
        ],
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PO_VOIDED');

    // okPo 不應被改（rollback）
    const reloadedOk = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: okPo.id } });
    expect(reloadedOk.paidAmount.toString()).toBe('0');
  });

  it('跨租戶：批次包含他人 PO → PARTIAL_NOT_FOUND，整批 rollback', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const supplierA = await createSupplier(userA.id);
    const poA = await createPurchaseOrder(userA.id, supplierA.id, { total: '500' });

    const userB = await createUser({ email: 'b@x.com' });
    const supplierB = await createSupplier(userB.id);
    const poB = await createPurchaseOrder(userB.id, supplierB.id, { total: '300' });
    setTestUser(userB);

    const res = await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        items: [
          { purchaseOrderId: poB.id, clientRequestId: crypto.randomUUID() },
          { purchaseOrderId: poA.id, clientRequestId: crypto.randomUUID() }, // 不屬於 B
        ],
      },
    });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PARTIAL_NOT_FOUND');

    // poB 不應被改（rollback）
    const reloadedB = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: poB.id } });
    expect(reloadedB.paidAmount.toString()).toBe('0');
  });

  it('idempotency：批次中相同 clientRequestId 跳過', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { total: '500' });
    const cid = crypto.randomUUID();

    // 先 batch 一次
    await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        items: [{ purchaseOrderId: po.id, clientRequestId: cid }],
      },
    });

    // 再 batch 一次（相同 cid，但已付清也會跳過）
    const res = await call(POST, {
      method: 'POST',
      body: {
        paidAt: '2026-05-05',
        items: [{ purchaseOrderId: po.id, clientRequestId: cid }],
      },
    });

    expect(res.status).toBe(200);
    // PO 還是被付清的金額
    const reloaded = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(reloaded.paidAmount.toString()).toBe('500');

    // payments 表只有一筆
    const payments = await prisma.payment.findMany({
      where: { purchaseOrderId: po.id },
    });
    expect(payments).toHaveLength(1);
  });

  it('Zod 驗證：超過 50 筆被擋下', async () => {
    const user = await createUser();
    const items = Array.from({ length: 51 }, () => ({
      purchaseOrderId: 'cl' + 'a'.repeat(23),
      clientRequestId: crypto.randomUUID(),
    }));

    const res = await call(POST, {
      method: 'POST',
      body: { paidAt: '2026-05-05', items },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
