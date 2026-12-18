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

// GET /api/payables?view=...
//
import { describe, it, expect } from 'vitest';
import { GET } from '@/app/api/payables/route';
import { call, createPurchaseOrder, createSupplier, createUser, setTestUser } from './helpers';

const today = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
const daysFromToday = (offset: number) => {
  const d = today();
  d.setDate(d.getDate() + offset);
  return d;
};

describe('GET /api/payables', () => {
  describe('view=due-list', () => {
    it('回傳未付清的 PO + summary', async () => {
      const user = await createUser();
      const supplier = await createSupplier(user.id);

      // 1 張未付 + 1 張部分已付 + 1 張全付（不應出現）
      await createPurchaseOrder(user.id, supplier.id, {
        total: '500',
        dueDate: daysFromToday(3), // 7 天內
      });
      await createPurchaseOrder(user.id, supplier.id, {
        total: '1000',
        paidAmount: '300',
        dueDate: daysFromToday(-5), // 已逾期
      });
      await createPurchaseOrder(user.id, supplier.id, {
        total: '200',
        paidAmount: '200',
      });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=due-list' });

      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(2); // 已付清的不算
      expect(res.body.data.summary.overdueCount).toBe(1);
      expect(res.body.data.summary.dueSoonCount).toBe(1);
      expect(res.body.data.summary.unpaidCount).toBe(2);
    });

    it('item 含 paymentTermType 給付款 modal 智慧推斷用', async () => {
      const user = await createUser();
      const supplier = await createSupplier(user.id);
      await createPurchaseOrder(user.id, supplier.id, {
        total: '500',
        paymentTermType: 'EOM_NET_DAYS',
        paymentTermDays: 30,
      });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=due-list' });

      expect(res.status).toBe(200);
      expect(res.body.data.items[0].paymentTermType).toBe('EOM_NET_DAYS');
    });

    it('已作廢 PO 不出現', async () => {
      const user = await createUser();
      const supplier = await createSupplier(user.id);
      await createPurchaseOrder(user.id, supplier.id, {
        total: '500',
        voidedAt: new Date(),
      });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=due-list' });
      expect(res.body.data.items).toHaveLength(0);
    });

    it('多租戶隔離', async () => {
      const userA = await createUser({ email: 'a@x.com' });
      const supplierA = await createSupplier(userA.id);
      await createPurchaseOrder(userA.id, supplierA.id, { total: '500' });

      const userB = await createUser({ email: 'b@x.com' });
      const supplierB = await createSupplier(userB.id);
      await createPurchaseOrder(userB.id, supplierB.id, { total: '999' });

      setTestUser(userA);
      const res = await call(GET, { method: 'GET', path: '/api/payables?view=due-list' });
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.items[0].total).toBe('500.00');
    });
  });

  describe('view=monthly', () => {
    it('依到期日月份分組', async () => {
      const user = await createUser();
      const supplier = await createSupplier(user.id);
      await createPurchaseOrder(user.id, supplier.id, {
        total: '500',
        dueDate: new Date('2026-05-15'),
      });
      await createPurchaseOrder(user.id, supplier.id, {
        total: '300',
        dueDate: new Date('2026-05-20'),
      });
      await createPurchaseOrder(user.id, supplier.id, {
        total: '200',
        dueDate: new Date('2026-06-10'),
      });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=monthly' });

      expect(res.status).toBe(200);
      const may = res.body.data.monthly.find((m: any) => m.month === '2026-05');
      const jun = res.body.data.monthly.find((m: any) => m.month === '2026-06');
      expect(may?.amount).toBe('800.00');
      expect(jun?.amount).toBe('200.00');
    });
  });

  describe('view=by-supplier', () => {
    it('依廠商加總，排序由大到小', async () => {
      const user = await createUser();
      const s1 = await createSupplier(user.id, { name: '大' });
      const s2 = await createSupplier(user.id, { name: '小' });

      await createPurchaseOrder(user.id, s1.id, { total: '5000' });
      await createPurchaseOrder(user.id, s1.id, { total: '3000' });
      await createPurchaseOrder(user.id, s2.id, { total: '500' });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=by-supplier' });

      expect(res.status).toBe(200);
      expect(res.body.data.suppliers).toHaveLength(2);
      expect(res.body.data.suppliers[0].name).toBe('大');
      expect(res.body.data.suppliers[0].remaining).toBe('8000.00');
    });
  });

  describe('view=aging', () => {
    it('6 個帳齡 bucket 全有回傳', async () => {
      const user = await createUser();
      const supplier = await createSupplier(user.id);
      await createPurchaseOrder(user.id, supplier.id, {
        total: '500',
        dueDate: daysFromToday(10),
      });
      await createPurchaseOrder(user.id, supplier.id, {
        total: '300',
        dueDate: daysFromToday(-15),
      });

      const res = await call(GET, { method: 'GET', path: '/api/payables?view=aging' });

      expect(res.status).toBe(200);
      const buckets = res.body.data.aging.map((a: any) => a.bucket);
      expect(buckets).toEqual(
        expect.arrayContaining([
          'NOT_DUE',
          'OVERDUE_1_30',
          'OVERDUE_31_60',
          'OVERDUE_61_90',
          'OVERDUE_91_180',
          'OVERDUE_180_PLUS',
        ]),
      );
      const notDue = res.body.data.aging.find((a: any) => a.bucket === 'NOT_DUE');
      expect(Number(notDue.amount)).toBe(500);
    });
  });
});
