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

// GET / POST /api/purchase-orders
//
import { describe, it, expect } from 'vitest';
import { GET, POST } from '@/app/api/purchase-orders/route';
import { prisma } from '@/lib/prisma';
import { call, createSupplier, createUser, setTestUser, createPurchaseOrder } from './helpers';

describe('POST /api/purchase-orders', () => {
  it('happy path：建 PO + items + 自動算到期日（依 supplier CASH 條件 → 當天）', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id, { name: '塑膠股份', paymentTermType: 'CASH' });

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierId: supplier.id,
        orderDate: '2026-05-05',
        taxRate: '0.05',
        taxIncluded: false,
        items: [
          { itemName: 'PE 塑膠粒', unit: '包', quantity: '50', unitPrice: '850' },
          { itemName: 'PP 塑膠粒', unit: '包', quantity: '30', unitPrice: '920' },
        ],
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.status).toBe('CONFIRMED');
    // 50*850 + 30*920 = 42500 + 27600 = 70100，含 5% 稅 = 73605
    expect(res.body.data.total).toBe('73605.00');
    expect(res.body.data.dueDate).toMatch(/2026-05-05/); // CASH = 當天
  });

  it('paymentTermType 覆寫：廠商是 CASH 但這次月結 30 天 → dueDate 變月底+30', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id, { paymentTermType: 'CASH' });

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierId: supplier.id,
        orderDate: '2026-05-05',
        taxRate: '0.05',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '1', unitPrice: '1000' }],
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      },
    });

    expect(res.status).toBe(201);
    // 5 月底 + 30 天 = 6/30
    expect(res.body.data.dueDate).toMatch(/2026-06-30/);
    // 快照寫入 PO
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: res.body.data.id } });
    expect(po.paymentTermType).toBe('EOM_NET_DAYS');
    expect(po.paymentTermDays).toBe(30);
  });

  it('asDraft=true → status DRAFT，0 元也接受', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierId: supplier.id,
        orderDate: '2026-05-05',
        taxRate: '0',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '0', unitPrice: '0' }],
        asDraft: true,
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('DRAFT');
  });

  it('CONFIRMED 0 元 → ZERO_TOTAL', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierId: supplier.id,
        orderDate: '2026-05-05',
        taxRate: '0',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '0', unitPrice: '0' }],
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ZERO_TOTAL');
  });

  it('沒給 supplierId 也沒給 supplierName → VALIDATION_ERROR', async () => {
    await createUser();

    const res = await call(POST, {
      method: 'POST',
      body: {
        orderDate: '2026-05-05',
        taxRate: '0.05',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '1', unitPrice: '100' }],
      },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('supplierName 不存在 → 自動建 supplier（CASH 預設）', async () => {
    const user = await createUser();

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierName: '新廠商 ABC',
        orderDate: '2026-05-05',
        taxRate: '0.05',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '1', unitPrice: '1000' }],
      },
    });

    expect(res.status).toBe(201);
    const created = await prisma.supplier.findFirstOrThrow({
      where: { userId: user.id, name: '新廠商 ABC' },
    });
    expect(created.paymentTermType).toBe('CASH');
  });

  it('initialPayments：建單時帶初始付款 → Decimal 累加無浮點誤差', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);

    const res = await call(POST, {
      method: 'POST',
      body: {
        supplierId: supplier.id,
        orderDate: '2026-05-05',
        taxRate: '0',
        taxIncluded: false,
        items: [{ itemName: 'X', unit: '式', quantity: '1', unitPrice: '0.60' }],
        initialPayments: [
          { amount: '0.10', paidAt: '2026-05-05', clientRequestId: crypto.randomUUID() },
          { amount: '0.20', paidAt: '2026-05-05', clientRequestId: crypto.randomUUID() },
          { amount: '0.30', paidAt: '2026-05-05', clientRequestId: crypto.randomUUID() },
        ],
      },
    });

    expect(res.status).toBe(201);
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { id: res.body.data.id } });
    expect(po.paidAmount.toString()).toBe('0.6'); // 不是 0.6000000000000001
  });
});

describe('GET /api/purchase-orders', () => {
  it('只回本租戶的 PO（多租戶隔離）', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const supplierA = await createSupplier(userA.id);
    await createPurchaseOrder(userA.id, supplierA.id, { total: '500' });
    await createPurchaseOrder(userA.id, supplierA.id, { total: '300' });

    const userB = await createUser({ email: 'b@x.com' });
    const supplierB = await createSupplier(userB.id);
    await createPurchaseOrder(userB.id, supplierB.id, { total: '999' });

    setTestUser(userA);
    const res = await call(GET, { method: 'GET', path: '/api/purchase-orders?page=1&pageSize=20' });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.total).toBe(2);
  });

  it('依 status 過濾', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    await createPurchaseOrder(user.id, supplier.id, { status: 'DRAFT' });
    await createPurchaseOrder(user.id, supplier.id, { status: 'CONFIRMED' });
    await createPurchaseOrder(user.id, supplier.id, { status: 'CONFIRMED' });

    const res = await call(GET, { method: 'GET', path: '/api/purchase-orders?status=CONFIRMED' });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
  });
});

describe('POST /api/purchase-orders 重送（clientRequestId）', () => {
  const KEY = 'form-0123456789';
  const order = (extra: object = {}) => ({
    orderDate: '2026-12-01',
    taxRate: '0',
    items: [{ itemName: '高麗菜', unit: '箱', quantity: '2', unitPrice: '500' }],
    clientRequestId: KEY,
    ...extra,
  });
  const create = (body: object) => call(POST, { method: 'POST', body });
  const orders = (userId: string) => prisma.purchaseOrder.findMany({ where: { userId }, include: { items: true, payments: true } });

  it('同一份表單再送一次：回原本那張，不多建、不多記一筆操作紀錄', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    // 發票號碼與付款各自有唯一限制，重送時不能被它們擋成「重複」
    const body = order({
      supplierId: supplier.id,
      invoiceNumber: 'AB12345678',
      initialPayments: [{ amount: '300', paidAt: '2026-12-01', clientRequestId: 'pay-0123456789' }],
    });
    const first = await create(body);
    const again = await create(body);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual({ ...first.body.data, updatedAt: expect.any(String), idempotent: true });
    expect(await orders(user.id)).toMatchObject([{ id: first.body.data.id, items: [{}], payments: [{}] }]);
    expect(await prisma.auditLog.count({ where: { userId: user.id, action: 'PURCHASE_ORDER_CREATED' } })).toBe(1);
  });

  it.each(['既有供應商', '新供應商'])('五個請求同時到（%s）：只建一張，五個都拿到同一張', async (kind) => {
    const user = await createUser();
    const supplier = kind === '新供應商' ? { supplierName: '新廠商' } : { supplierId: (await createSupplier(user.id)).id };
    const rs = await Promise.all(Array.from({ length: 5 }, () => create(order(supplier))));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect(await orders(user.id)).toHaveLength(1);
  });

  it('第一次順便建了新供應商，重新整理後改送供應商編號：還是同一張', async () => {
    const user = await createUser();
    const first = await create(order({ supplierName: '新廠商' }));
    const again = await create(order({ supplierId: first.body.data.supplierId }));
    expect(again.body.data?.id).toBe(first.body.data.id);
    expect(await orders(user.id)).toHaveLength(1);
  });

  // 不能默默回成功：使用者會以為改的內容存進去了
  it.each([
    ['單價', { items: [{ itemName: '高麗菜', unit: '箱', quantity: '2', unitPrice: '600' }] }],
    ['備註', { notes: '後來補的' }],
    ['改存草稿', { asDraft: true }],
  ])('內容改過再送（%s）：409 說明已經建了哪一張，不改也不多建', async (_name, changed) => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const first = await create(order({ supplierId: supplier.id }));
    const again = await create(order({ supplierId: supplier.id, ...changed }));
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_CREATED', details: { id: first.body.data.id } });
    expect(again.body.error.message).toContain(first.body.data.orderNumber);
    expect(await orders(user.id)).toMatchObject([{ notes: null, status: 'CONFIRMED' }]);
    expect((await orders(user.id))[0].total.toFixed(2)).toBe('1000.00');
  });

  it('先存草稿、再按確認建立：409 說明是草稿，不能回成功', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const first = await create(order({ supplierId: supplier.id, asDraft: true }));
    const again = await create(order({ supplierId: supplier.id }));
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_CREATED', details: { id: first.body.data.id }, message: expect.stringContaining('存成草稿') });
    expect(await orders(user.id)).toMatchObject([{ status: 'DRAFT' }]);
  });

  it('那張已經作廢：409，不能回成功', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const first = await create(order({ supplierId: supplier.id }));
    await prisma.purchaseOrder.update({ where: { id: first.body.data.id }, data: { voidedAt: new Date(), status: 'CANCELLED' } });
    const again = await create(order({ supplierId: supplier.id }));
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_CREATED', message: expect.stringContaining('作廢') });
  });

  it('別人用到同一個編號不受影響，也看不到對方的單', async () => {
    const a = await createUser();
    const first = await create(order({ supplierName: '甲' }));
    const b = await createUser();
    const other = await create(order({ supplierName: '甲' }));
    expect(other.status).toBe(201);
    expect(other.body.data.id).not.toBe(first.body.data.id);
    // 重送才會去查原本那張，要拿到自己的
    const again = await create(order({ supplierName: '甲' }));
    expect([again.status, again.body.data?.id]).toEqual([200, other.body.data.id]);
    expect([await orders(a.id), await orders(b.id)].map((o) => o.length)).toEqual([1, 1]);
  });

  it('發票號碼跟別張重複：仍然說是發票重複', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    await create(order({ supplierId: supplier.id, invoiceNumber: 'AB12345678', clientRequestId: 'form-other-001' }));
    const r = await create(order({ supplierId: supplier.id, invoiceNumber: 'AB12345678' }));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('DUPLICATE_INVOICE');
  });

  it('沒帶編號（更新前就開著的頁面）：照舊建單', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const body = order({ supplierId: supplier.id, clientRequestId: undefined });
    expect([(await create(body)).status, (await create(body)).status]).toEqual([201, 201]);
    expect(await orders(user.id)).toHaveLength(2);
  });
});
