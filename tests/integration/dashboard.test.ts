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

// GET /api/dashboard
//
import { describe, it, expect } from 'vitest';
import { GET } from '@/app/api/dashboard/route';
import { call, createPurchaseOrder, createSupplier, createUser } from './helpers';

describe('GET /api/dashboard', () => {
  it('happy path：KPI / monthly / supplierPie / upcoming 全有回傳', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id, { name: '本月廠商' });
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // 本月 2 張
    await createPurchaseOrder(user.id, supplier.id, {
      total: '5000',
      orderDate: today,
      dueDate: new Date(today.getTime() + 5 * 86400000),
    });
    await createPurchaseOrder(user.id, supplier.id, {
      total: '3000',
      orderDate: today,
      dueDate: new Date(today.getTime() + 10 * 86400000),
    });

    const res = await call(GET, { method: 'GET', path: '/api/dashboard' });

    expect(res.status).toBe(200);
    expect(res.body.data.kpi.thisMonthCount).toBe(2);
    expect(Number(res.body.data.kpi.thisMonthTotal)).toBe(8000);
    expect(res.body.data.monthly).toHaveLength(6);
    expect(res.body.data.supplierPie.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.data.upcoming)).toBe(true);
  });

  it('?traceItem 過長被 Zod 擋下', async () => {
    await createUser();
    const long = 'a'.repeat(200);
    const res = await call(GET, {
      method: 'GET',
      path: `/api/dashboard?traceItem=${long}`,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('priceTrend 自動挑本月最高金額品項', async () => {
    const user = await createUser();
    const supplier = await createSupplier(user.id);
    const today = new Date();

    await createPurchaseOrder(user.id, supplier.id, {
      total: '10000',
      orderDate: today,
      items: [{ itemName: 'PE 塑膠粒', unit: '包', quantity: '10', unitPrice: '1000' }],
    });
    await createPurchaseOrder(user.id, supplier.id, {
      total: '500',
      orderDate: today,
      items: [{ itemName: '雜項', unit: '式', quantity: '1', unitPrice: '500' }],
    });

    const res = await call(GET, { method: 'GET', path: '/api/dashboard' });
    expect(res.status).toBe(200);
    expect(res.body.data.priceTrend.item).toBe('PE 塑膠粒');
  });

  it('空資料：thisMonthCount=0, monthly 仍有 6 個 bucket', async () => {
    await createUser();
    const res = await call(GET, { method: 'GET', path: '/api/dashboard' });
    expect(res.status).toBe(200);
    expect(res.body.data.kpi.thisMonthCount).toBe(0);
    expect(res.body.data.monthly).toHaveLength(6);
  });
});
