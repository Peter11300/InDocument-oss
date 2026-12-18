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
