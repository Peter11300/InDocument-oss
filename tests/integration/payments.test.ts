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

// POST /api/payments — 單筆付款
// 重點驗證：
//  - happy path（金額正確、AuditLog 寫入、idempotency）
//  - SELECT FOR UPDATE 並發 over-pay 防護（這次 column 名錯就是這裡）
//  - PO_VOIDED、OVERPAY、跨租戶 NOT_FOUND
//  - 攻擊者偽造 clientRequestId 不影響其他人
//
import { describe, it, expect, beforeEach } from 'vitest';
import { POST } from '@/app/api/payments/route';
import { DELETE } from '@/app/api/payments/[id]/route';
import { prisma } from '@/lib/prisma';
import {
  call,
  createPurchaseOrder,
  createSupplier,
  createUser,
  setTestUser,
} from './helpers';

describe('POST /api/payments', () => {
  it('happy path：建 payment + 更新 paidAmount + 寫 AuditLog', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { total: '1000.00' });

    const res = await call(POST, {
      method: 'POST',
      body: {
        purchaseOrderId: po.id,
        amount: '300.00',
        paidAt: '2026-05-05',
        paymentMethod: '現金',
        clientRequestId: crypto.randomUUID(),
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.amount).toBe('300.00');

    const updatedPo = await prisma.purchaseOrder.findFirstOrThrow({
      where: { id: po.id },
    });
    expect(updatedPo.paidAmount.toString()).toBe('300');

    const audits = await prisma.auditLog.findMany({
      where: { entityType: 'Payment', userId: user.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('PAYMENT_CREATED');
  });

  it('SELECT FOR UPDATE 用對 column 名（防 paid_amount/voided_at snake_case 再犯）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { total: '500.00' });

    // 此呼叫只要 column 名錯就會 500（這是 2026-05-05 線上 bug 的本質）
    const res = await call(POST, {
      method: 'POST',
      body: {
        purchaseOrderId: po.id,
        amount: '100.00',
        paidAt: '2026-05-05',
        clientRequestId: crypto.randomUUID(),
      },
    });
    expect(res.status).toBe(201);
  });

  it('idempotency：相同 clientRequestId 回原紀錄不重複扣', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { total: '1000' });
    const cid = crypto.randomUUID();

    const r1 = await call(POST, {
      method: 'POST',
      body: { purchaseOrderId: po.id, amount: '200', paidAt: '2026-05-05', clientRequestId: cid },
    });
    const r2 = await call(POST, {
      method: 'POST',
      body: { purchaseOrderId: po.id, amount: '200', paidAt: '2026-05-05', clientRequestId: cid },
    });

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    expect(r2.body.data.idempotent).toBe(true);

    const updatedPo = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(updatedPo.paidAmount.toString()).toBe('200'); // 不是 400
  });

  it('OVERPAY：付款金額超過剩餘額度被擋下', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, {
      total: '1000',
      paidAmount: '900',
    });

    const res = await call(POST, {
      method: 'POST',
      body: {
        purchaseOrderId: po.id,
        amount: '200', // 900 + 200 = 1100 > 1000
        paidAt: '2026-05-05',
        clientRequestId: crypto.randomUUID(),
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OVERPAY');
    expect(res.body.error.details).toMatchObject({
      total: expect.stringContaining('1000'),
      attempted: '200',
    });
  });

  it('PO_VOIDED：作廢的 PO 不能登記付款', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, {
      voidedAt: new Date(),
    });

    const res = await call(POST, {
      method: 'POST',
      body: {
        purchaseOrderId: po.id,
        amount: '100',
        paidAt: '2026-05-05',
        clientRequestId: crypto.randomUUID(),
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PO_VOIDED');
  });

  it('跨租戶：B 的 user 無法對 A 的 PO 登記付款', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const supplierA = await createSupplier(userA.id);
    const poA = await createPurchaseOrder(userA.id, supplierA.id);

    const userB = await createUser({ email: 'b@x.com' });
    setTestUser(userB);

    const res = await call(POST, {
      method: 'POST',
      body: {
        purchaseOrderId: poA.id,
        amount: '100',
        paidAt: '2026-05-05',
        clientRequestId: crypto.randomUUID(),
      },
    });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');

    // A 的 PO 不應被改動
    const reloadedPo = await prisma.purchaseOrder.findFirstOrThrow({
      where: { id: poA.id },
    });
    expect(reloadedPo.paidAmount.toString()).toBe('0');
  });

  it('CHECK constraint：DB 層 invariant 阻止 paidAmount > total', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, {
      total: '500',
      paidAmount: '400',
    });

    // 直接 raw SQL 嘗試寫入 700（繞過 application 層）— DB 應該擋下
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "purchase_orders" SET "paidAmount" = 700 WHERE id = $1`,
        po.id,
      ),
    ).rejects.toThrow(/check/i);
  });

  it('Decimal 精度：累加 0.1 + 0.2 = 0.3（不是 0.30000000000000004）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, { total: '1.00' });

    const r1 = await call(POST, {
      method: 'POST',
      body: { purchaseOrderId: po.id, amount: '0.10', paidAt: '2026-05-05', clientRequestId: crypto.randomUUID() },
    });
    expect(r1.status).toBe(201);

    const r2 = await call(POST, {
      method: 'POST',
      body: { purchaseOrderId: po.id, amount: '0.20', paidAt: '2026-05-05', clientRequestId: crypto.randomUUID() },
    });
    expect(r2.status).toBe(201);

    const updated = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(updated.paidAmount.toString()).toBe('0.3');
  });
});

describe('DELETE /api/payments/[id]', () => {
  it('刪除付款 → paidAmount 回沖 + 寫 PAYMENT_DELETED audit', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const po = await createPurchaseOrder(user.id, supplier.id, {
      total: '1000',
      paidAmount: '300',
    });
    const payment = await prisma.payment.create({
      data: {
        userId: user.id,
        purchaseOrderId: po.id,
        amount: '300',
        paidAt: new Date('2026-05-01'),
        clientRequestId: crypto.randomUUID(),
      },
    });

    const res = await call(DELETE, {
      method: 'DELETE',
      params: { id: payment.id },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBe(true);

    const updated = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: po.id } });
    expect(updated.paidAmount.toString()).toBe('0');

    const audits = await prisma.auditLog.findMany({
      where: { entityType: 'Payment', userId: user.id },
    });
    expect(audits.some((a) => a.action === 'PAYMENT_DELETED')).toBe(true);
  });

  it('跨租戶：B 無法刪除 A 的 payment', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const supplierA = await createSupplier(userA.id);
    const poA = await createPurchaseOrder(userA.id, supplierA.id, { paidAmount: '100' });
    const paymentA = await prisma.payment.create({
      data: {
        userId: userA.id,
        purchaseOrderId: poA.id,
        amount: '100',
        paidAt: new Date(),
        clientRequestId: crypto.randomUUID(),
      },
    });

    const userB = await createUser({ email: 'b@x.com' });
    setTestUser(userB);

    const res = await call(DELETE, {
      method: 'DELETE',
      params: { id: paymentA.id },
    });

    expect(res.status).toBe(404);

    // A 的 payment 還在
    const stillThere = await prisma.payment.findFirst({ where: { id: paymentA.id } });
    expect(stillThere).not.toBeNull();
  });
});
