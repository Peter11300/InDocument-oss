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

// GET / POST /api/suppliers
// GET / PATCH / DELETE /api/suppliers/[id]
//
import { describe, it, expect } from 'vitest';
import { GET, POST } from '@/app/api/suppliers/route';
import {
  GET as GET_ID,
  PATCH,
  DELETE,
} from '@/app/api/suppliers/[id]/route';
import { prisma } from '@/lib/prisma';
import { renderAuditDiff } from '@/lib/po/audit-renderer';
import { call, createPurchaseOrder, createSupplier, createUser, setTestUser } from './helpers';

describe('GET /api/suppliers', () => {
  it('依名稱排序', async () => {
    const user = await createUser();
    await createSupplier(user.id, { name: '丙' });
    await createSupplier(user.id, { name: '甲' });
    await createSupplier(user.id, { name: '乙' });

    const res = await call(GET, { method: 'GET' });
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: any) => s.name)).toEqual(['丙', '乙', '甲'].sort());
  });

  it('多租戶隔離', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    await createSupplier(userA.id, { name: 'A 的廠商' });

    const userB = await createUser({ email: 'b@x.com' });
    await createSupplier(userB.id, { name: 'B 的廠商' });

    setTestUser(userA);
    const res = await call(GET, { method: 'GET' });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('A 的廠商');
  });
});

describe('POST /api/suppliers', () => {
  it('建立 supplier，userId 自動注入（攻擊者偽造會被覆寫）', async () => {
    const user = await createUser();

    const res = await call(POST, {
      method: 'POST',
      body: {
        name: '新廠商',
        contactName: '王小明',
        phone: '0912345678',
        taxId: '12345678',
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 30,
        userId: 'attacker-id', // ← 試圖偽造
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.data.userId).toBe(user.id); // 不是 attacker-id
  });

  it('驗證錯誤：name 空字串', async () => {
    await createUser();
    const res = await call(POST, {
      method: 'POST',
      body: { name: '', paymentTermType: 'CASH', paymentTermDays: 0 },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('同 user 重複 name → 409 DUPLICATE（使用者能處理，不是伺服器錯誤）', async () => {
    const user = await createUser();
    await createSupplier(user.id, { name: '同名廠商' });

    const res = await call(POST, {
      method: 'POST',
      body: { name: '同名廠商', paymentTermType: 'CASH', paymentTermDays: 0 },
    });

    expect(res.status).toBe(409);
  });
});

describe('GET /api/suppliers/[id]', () => {
  it('happy path', async () => {
    const user = await createUser();
    const s = await createSupplier(user.id, { name: 'X' });

    const res = await call(GET_ID, { method: 'GET', params: { id: s.id } });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('X');
  });

  it('跨租戶 → 404', async () => {
    const userA = await createUser({ email: 'a@x.com' });
    const sA = await createSupplier(userA.id);
    const userB = await createUser({ email: 'b@x.com' });
    setTestUser(userB);

    const res = await call(GET_ID, { method: 'GET', params: { id: sA.id } });
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/suppliers/[id]', () => {
  it('改 paymentTermType + days', async () => {
    const user = await createUser();
    const s = await createSupplier(user.id, { paymentTermType: 'CASH' });

    const res = await call(PATCH, {
      method: 'PATCH',
      body: { paymentTermType: 'EOM_NET_DAYS', paymentTermDays: 60 },
      params: { id: s.id },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.paymentTermType).toBe('EOM_NET_DAYS');
    expect(res.body.data.paymentTermDays).toBe(60);
  });
});

describe('供應商修改紀錄', () => {
  const ACCOUNT = '808-1234-5678901';

  async function setup() {
    const user = await createUser();
    const s = await createSupplier(user.id);
    await prisma.supplier.update({ where: { id: s.id }, data: { bankAccountNumber: ACCOUNT } });
    return s;
  }
  /** 最新一筆紀錄，換成操作紀錄頁顯示的「欄位 → 說明」 */
  async function lastLog() {
    const log = await prisma.auditLog.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    const changes = Object.fromEntries(renderAuditDiff(log.action, log.diff).map((c) => [c.label, c.text]));
    return { raw: JSON.stringify(log.diff), changes };
  }
  const patch = (id: string, body: unknown) => call(PATCH, { method: 'PATCH', body, params: { id } });

  it('地址、Email、手機、LINE、類別、匯款資料改了都看得到；整串帳號不進紀錄', async () => {
    const s = await setup();
    const res = await patch(s.id, {
      address: '台南市中西區', email: 'shop@example.com', mobile: '0912345678', lineId: 'shop1', category: 'MEAT',
      bankName: '玉山銀行(808)', bankAccountName: '王小明', bankAccountNumber: '9990001112223',
    });
    expect(res.status).toBe(200);
    const { raw, changes } = await lastLog();
    expect(changes).toEqual({
      地址: '從 (空) 改為 「台南市中西區」',
      Email: '從 (空) 改為 「shop@example.com」',
      行動電話: '從 (空) 改為 「0912345678」',
      'LINE ID': '從 (空) 改為 「shop1」',
      商品類別: '從 (空) 改為 肉品',
      銀行名稱: '從 (空) 改為 「玉山銀行(808)」',
      匯款戶名: '從 (空) 改為 「王小明」',
      匯款帳號: '從 「…8901」 改為 「…2223」',
    });
    expect(raw).not.toContain('5678901');
    expect(raw).not.toContain('9990001112223');
  });

  it('只改帳號前面幾碼：末 4 碼一樣，也看得出有改', async () => {
    const s = await setup();
    await patch(s.id, { bankAccountNumber: '700-9999-9998901' });
    expect((await lastLog()).changes).toEqual({ 匯款帳號: '從 「…8901」 改為 「…8901（號碼有改）」' });
  });

  it('沒動到帳號就不列；清掉帳號顯示 (空)', async () => {
    const s = await setup();
    await patch(s.id, { notes: '改備註', bankAccountNumber: ACCOUNT });
    expect(Object.keys((await lastLog()).changes)).toEqual(['備註']);
    await patch(s.id, { bankAccountNumber: '' });
    expect((await lastLog()).changes).toEqual({ 匯款帳號: '從 「…8901」 改為 (空)' });
  });

  it('太短的帳號只寫「已填」：留末 4 碼等於整串都留下來', async () => {
    const s = await setup();
    await patch(s.id, { bankAccountNumber: '12345678' });
    const { raw, changes } = await lastLog();
    expect(changes).toEqual({ 匯款帳號: '從 「…8901」 改為 「已填」' });
    expect(raw).not.toContain('5678');
  });

  it('刪除供應商也留得住匯款帳號末 4 碼，不留整串', async () => {
    const s = await setup();
    await call(DELETE, { method: 'DELETE', params: { id: s.id } });
    const { raw, changes } = await lastLog();
    expect(changes['匯款帳號']).toBe('從 「…8901」 改為 (空)');
    expect(raw).not.toContain('5678901');
  });
});

describe('DELETE /api/suppliers/[id]', () => {
  it('沒關聯 PO → 可刪', async () => {
    const user = await createUser();
    const s = await createSupplier(user.id);

    const res = await call(DELETE, { method: 'DELETE', params: { id: s.id } });
    expect(res.status).toBe(200);

    const reloaded = await prisma.supplier.findFirst({ where: { id: s.id } });
    expect(reloaded).toBeNull();
  });

  it('有關聯 PO → IN_USE 不可刪', async () => {
    const user = await createUser();
    const s = await createSupplier(user.id);
    await createPurchaseOrder(user.id, s.id);

    const res = await call(DELETE, { method: 'DELETE', params: { id: s.id } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IN_USE');

    const reloaded = await prisma.supplier.findFirst({ where: { id: s.id } });
    expect(reloaded).not.toBeNull();
  });
});
