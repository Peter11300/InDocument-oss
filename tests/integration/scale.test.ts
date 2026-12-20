/**
 * 規模測試：一家店累積多年單據後，熱路徑讀的資料量只跟「未付筆數／近期筆數」有關，不跟歷史總量有關。
 *
 * 斷言用 EXPLAIN 的 buffer 數（讀了幾個 8KB 頁），不用毫秒：毫秒在忙碌的 CI 上會飄，buffer 數是固定的。
 * 要看毫秒：SCALE_POS=60000 BENCH=1 npx vitest run --config vitest.integration.config.ts tests/integration/scale.test.ts
 */
import { vi } from 'vitest';

vi.mock('@/lib/auth.config', () => ({ authConfig: { providers: [], callbacks: {} } }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null), handlers: {}, signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/env', () => ({
  env: new Proxy({}, {
    get: (_t, k: string) => k === 'NODE_ENV' ? (process.env.NODE_ENV ?? 'test') : (process.env[k] ?? ''),
  }),
}));
vi.mock('@/lib/require-user', () => ({
  UnauthorizedError: class extends Error {},
  requireUser: vi.fn(async () => (globalThis as { __testUser?: unknown }).__testUser),
}));

// 要攔 SQL 就得在建立 client 時打開 query 事件，所以換掉共用的那一個
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client');
  return { prisma: new PrismaClient({ log: [{ emit: 'event', level: 'query' }] }) };
});

import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { itemCounts, orderCountsBySupplier } from '@/lib/po/counts';
import { _clearRateLimitForTesting } from '@/lib/rate-limit';
import { GET as PAYABLES } from '@/app/api/payables/route';
import { GET as DASHBOARD } from '@/app/api/dashboard/route';
import { GET as LIST_PO, POST as CREATE_PO } from '@/app/api/purchase-orders/route';
import { POST as BATCH_PAY } from '@/app/api/payments/batch/route';
import { POST as BATCH_CONFIRM } from '@/app/api/drafts/batch-confirm/route';
import { call, createSupplier, createUser } from './helpers';

const N = Number(process.env.SCALE_POS ?? 12_000);
const PER_DAY = 20;
const OPEN = 200;

/** 每天 20 張、往回推 N/20 天；除了最近 OPEN 張，其餘都已付清 */
async function seed(userId: string, supplierId: string) {
  await prisma.$executeRawUnsafe(`
    INSERT INTO purchase_orders (id,"userId","supplierId","orderNumber","orderDate","dueDate",status,"sourceType",subtotal,"taxAmount",total,"paidAmount","updatedAt")
    SELECT 'po'||i, '${userId}', '${supplierId}', 'P-'||to_char(d,'YYYYMMDD')||'-'||lpad((i % ${PER_DAY} + 1)::text,3,'0'), d, d + 30,
           'CONFIRMED','MANUAL',1000,50,1050, CASE WHEN i < ${OPEN} THEN 0 ELSE 1050 END, now()
    FROM (SELECT i, (now() AT TIME ZONE 'Asia/Taipei')::date - i / ${PER_DAY} AS d FROM generate_series(0, ${N - 1}) i) t`);
  await prisma.$executeRawUnsafe(`
    INSERT INTO purchase_items (id,"purchaseOrderId","itemName",unit,quantity,"unitPrice",amount)
    SELECT 'it'||i||'_'||k, 'po'||i, '品項'||((i*7+k) % 60), 'kg', 1, 250, 250 FROM generate_series(0, ${N - 1}) i, generate_series(1,4) k`);
  await prisma.$executeRawUnsafe('VACUUM ANALYZE purchase_orders');
  await prisma.$executeRawUnsafe('VACUUM ANALYZE purchase_items');
}

type Plan = { 'Shared Hit Blocks': number; 'Shared Read Blocks': number };
/** 攔下 handler 實際送出的 SQL，逐句 EXPLAIN，回傳總共讀了幾個頁 */
async function buffersOf(run: () => Promise<unknown>): Promise<number> {
  const seen: Array<{ query: string; params: string }> = [];
  captured = seen;
  await run();
  await new Promise((r) => setTimeout(r, 50)); // query 事件是非同步送達的
  captured = null;
  expect(seen.length).toBeGreaterThan(0); // 沒攔到 SQL 的話，下面的 0 頁是假的
  let blocks = 0;
  for (const q of seen.filter((x) => /^\s*(SELECT|WITH)/i.test(x.query) && !/FOR UPDATE|advisory/.test(x.query))) {
    const params = JSON.parse(q.params.replace(/(\d{4}-\d\d-\d\d[ T][\d:.]+ ?\w*)(?=[,\]])/g, '"$1"')) as unknown[];
    const sql = q.query.replace(/\$(\d+)/g, (_m, i) => {
      const raw = params[Number(i) - 1];
      const v = Array.isArray(raw) ? `{${raw.join()}}` : raw;
      return typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
    });
    const [row] = await prisma.$queryRawUnsafe<Array<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
    const p = row['QUERY PLAN'][0].Plan;
    blocks += p['Shared Hit Blocks'] + p['Shared Read Blocks'];
    if (process.env.BENCH === '2') console.log(p['Shared Hit Blocks'] + p['Shared Read Blocks'], sql.replace(/\s+/g, ' ').slice(0, 160));
  }
  return blocks;
}
let captured: Array<{ query: string; params: string }> | null = null;

it(`${N} 張歷史單據`, async () => {
  (prisma as unknown as { $on: (e: string, cb: (q: { query: string; params: string }) => void) => void }).$on('query', (q) => captured?.push(q));
  const user = await createUser();
  const supplier = await createSupplier(user.id, { name: 'S', paymentTermType: 'NET_DAYS', paymentTermDays: 30 });
  await seed(user.id, supplier.id);

  const get = (h: typeof PAYABLES, path: string) => () => call(h, { method: 'GET', path });
  const item = { itemName: 'x', unit: '式', quantity: '1', unitPrice: '100' };
  const create = (body: object = {}) => call(CREATE_PO, { method: 'POST', body: { supplierId: supplier.id, orderDate: '2026-01-01', items: [item], ...body } });
  const targets: Record<string, () => Promise<unknown>> = {
    'payables due-list': get(PAYABLES, '/api/payables?view=due-list'),
    'payables monthly': get(PAYABLES, '/api/payables?view=monthly'),
    'payables by-supplier': get(PAYABLES, '/api/payables?view=by-supplier'),
    'payables aging': get(PAYABLES, '/api/payables?view=aging'),
    dashboard: get(DASHBOARD, '/api/dashboard'),
    'po list p1': get(LIST_PO, '/api/purchase-orders?pageSize=20'),
    'po create': () => create(),
    'po page counts': () => itemCounts(Array.from({ length: 200 }, (_, i) => `po${i}`)),
    'supplier page counts': () => orderCountsBySupplier(user.id),
  };

  const blocks: Record<string, number> = {};
  for (const [name, run] of Object.entries(targets)) {
    _clearRateLimitForTesting();
    blocks[name] = await buffersOf(run);
  }
  console.log('buffers', JSON.stringify(blocks));
  // 60,000 張實測：有部分索引 7–16 頁，沒有是 1,277 頁；12,000 張沒有索引約 260 頁
  const limits = {
    'payables due-list': 40, 'payables monthly': 40, 'payables by-supplier': 40, 'payables aging': 40,
    'po create': 40,
    'po page counts': 200 * 5, // 每張單幾頁，與明細表總量無關
  };
  for (const [name, max] of Object.entries(limits)) expect({ name, over: blocks[name] > max ? blocks[name] : 0 }).toEqual({ name, over: 0 });

  if (process.env.BENCH) {
    const median = async (run: () => Promise<unknown>, n = 25) => {
      const t: number[] = [];
      for (let i = 0; i < n + 5; i++) {
        _clearRateLimitForTesting();
        const t0 = performance.now();
        await run();
        if (i >= 5) t.push(performance.now() - t0);
      }
      return t.sort((a, b) => a - b)[n >> 1].toFixed(2);
    };
    for (const [name, run] of Object.entries(targets)) console.log(`ms ${name}: ${await median(run)}`);

    const once = async (name: string, prep: () => Promise<() => Promise<{ status: number }>>) => {
      const t: number[] = [];
      for (let i = 0; i < 5; i++) {
        const run = await prep();
        _clearRateLimitForTesting();
        const t0 = performance.now();
        const r = await run();
        t.push(performance.now() - t0);
        expect(r.status).toBe(200);
      }
      console.log(`ms ${name}: ${t.sort((a, b) => a - b)[2].toFixed(2)}`);
    };
    const make50 = async (status: 'CONFIRMED' | 'PENDING_REVIEW') => {
      const ids: string[] = [];
      for (let i = 0; i < 50; i++) {
        _clearRateLimitForTesting();
        ids.push(((await create()).body.data as { id: string }).id);
      }
      if (status !== 'CONFIRMED') await prisma.purchaseOrder.updateMany({ where: { id: { in: ids } }, data: { status } });
      return ids;
    };
    await once('batch pay 50', async () => {
      const ids = await make50('CONFIRMED');
      return () => call(BATCH_PAY, { method: 'POST', body: { paidAt: '2026-01-02', items: ids.map((id) => ({ purchaseOrderId: id, clientRequestId: randomUUID() })) } });
    });
    await once('batch confirm 50', async () => {
      const ids = await make50('PENDING_REVIEW');
      return () => call(BATCH_CONFIRM, { method: 'POST', body: { ids } });
    });
  }
}, 600_000);
