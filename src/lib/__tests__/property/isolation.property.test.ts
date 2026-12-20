/** 租戶隔離、登入白名單、限流、同步鎖：用模型對照隨機操作序列。 */
import { vi } from 'vitest';
vi.mock('@/lib/env', () => ({ env: new Proxy({}, { get: () => 'x' }) }));
vi.mock('../../env', () => ({ env: new Proxy({}, { get: () => 'x' }) }));
vi.mock('next-auth/providers/google', () => ({ default: () => ({}) }));

import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { createScopedPrisma, injectRelationFilter, injectUserIdFilter, injectUserIdInData, relationScopedFor } from '../../scoped-prisma';
import { authConfig } from '../../auth.config';
import { _clearRateLimitForTesting, checkRateLimit } from '../../rate-limit';
import { releaseUserSyncLock, tryAcquireUserSyncLock } from '../../drive/sync-lock';

describe('租戶隔離', () => {
  const hostile = fc.dictionary(fc.constantFrom('id', 'userId', 'name', 'OR', 'purchaseOrder'), fc.jsonValue());
  it('不管呼叫端傳什麼 where／data，userId 一定是自己的，其他條件原樣保留，且不改到輸入', () => {
    fc.assert(
      fc.property(hostile, fc.uuid(), (where, me) => {
        const before = JSON.stringify(where);
        expect(injectUserIdFilter({ where }, me).where).toEqual({ ...where, userId: me });
        expect(injectUserIdInData({ data: where }, me).data).toEqual({ ...where, userId: me });
        expect(injectRelationFilter({ where }, 'purchaseOrder', me).where.purchaseOrder.userId).toBe(me);
        expect(JSON.stringify(where)).toBe(before);
      }),
    );
  });

  // 沒有 DB 也能驗：被擋下的操作在送出前就丟 [scoped-prisma] 錯誤；沒擋的會走到連線階段
  it('有 userId 欄位的業務表，任何 Prisma 操作不是自動帶 userId 就是直接拒絕，沒有第三種', async () => {
    const INJECTED = new Set(['findFirst', 'findFirstOrThrow', 'findMany', 'count', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'create', 'aggregate', 'groupBy']);
    const db = createScopedPrisma('me') as unknown as Record<string, Record<string, (a: unknown) => Promise<unknown>>>;
    const leaks: string[] = [];
    for (const model of ['supplier', 'purchaseOrder', 'payment', 'attachment', 'auditLog', 'driveFile', 'knownMerchant', 'purchaseItem']) {
      for (const op of ['findUnique', 'findUniqueOrThrow', 'upsert', 'createMany', 'createManyAndReturn']) {
        if (INJECTED.has(op) || typeof db[model][op] !== 'function') continue;
        const message = await db[model][op]({ where: { id: 'x' }, create: {}, update: {}, data: [] }).then(() => '', (e: Error) => e.message);
        if (!message.includes('[scoped-prisma]')) leaks.push(`${model}.${op}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('schema 裡每張有 userId 的表都在保護清單內（例外要列出原因）', async () => {
    const { SCOPED_MODELS } = (await import('../../scoped-prisma')) as unknown as { SCOPED_MODELS: readonly string[] };
    const AUTH_TABLES = ['Account', 'Session']; // Auth.js 內部表，只有 adapter 會碰
    const withUserId = Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'userId')).map((m) => m.name);
    const missing = withUserId.filter((m) => !AUTH_TABLES.includes(m) && !SCOPED_MODELS?.includes(m[0].toLowerCase() + m.slice(1)));
    expect(missing).toEqual([]);
    expect(relationScopedFor('PurchaseItem')).not.toBeNull();
  });
});

describe('登入白名單（舊 bug：/brand/* 沒放行；不可因此放行相似路徑）', () => {
  const authorized = (pathname: string, loggedIn: boolean) =>
    (authConfig.callbacks as unknown as { authorized: (a: unknown) => boolean }).authorized({
      auth: loggedIn ? { user: { id: 'u' } } : null,
      request: { nextUrl: { pathname } },
    });
  it('未登入只能開公開路徑；登入後都能開', () => {
    const PUBLIC = /^(\/login$|\/api\/|\/_next|\/brand\/|\/favicon\.ico$)/;
    const path = fc.tuple(
      fc.constantFrom('/login', '/loginx', '/brand', '/brand/', '/brandx', '/payables', '/purchase-orders/', '/settings/line', '/favicon.ico', '/inbox/drafts', '/api/'),
      fc.stringMatching(/^[a-z0-9/]{0,10}$/),
    ).map((p) => p.join(''));
    fc.assert(
      fc.property(path, (p) => {
        expect(authorized(p, false)).toBe(PUBLIC.test(p));
        expect(authorized(p, true)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

describe('限流（固定視窗）與同步鎖：對照模型', () => {
  beforeEach(() => _clearRateLimitForTesting());

  it('任何請求序列：每個視窗放行數 ≤ limit，被擋時 retryAfter 之後一定放行', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), fc.array(fc.integer({ min: 0, max: 30_000 }), { maxLength: 80 }), (limit, gaps) => {
        _clearRateLimitForTesting();
        const config = { limit, windowMs: 60_000 };
        let now = 1_000_000;
        const allowedByWindow = new Map<number, number>();
        for (const g of gaps) {
          now += g;
          const r = checkRateLimit('k', config, now);
          if (r.allowed) {
            const n = (allowedByWindow.get(r.resetAt) ?? 0) + 1;
            allowedByWindow.set(r.resetAt, n);
            expect(n).toBeLessThanOrEqual(limit);
            expect(r.remaining).toBe(limit - n);
          } else {
            expect(allowedByWindow.get(r.resetAt)).toBe(limit);
            now += r.retryAfterSec * 1000;
            const retried = checkRateLimit('k', config, now);
            expect(retried.allowed).toBe(true);
            allowedByWindow.set(retried.resetAt, 1);
          }
        }
      }),
    );
  });

  it('同一使用者同時最多一個同步在跑；不同使用者互不影響', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c'), fc.boolean()), { maxLength: 60 }), (ops) => {
        const held = new Set<string>();
        for (const [u, acquire] of ops) {
          if (acquire) {
            expect(tryAcquireUserSyncLock(u).ok).toBe(!held.has(u));
            held.add(u);
          } else {
            releaseUserSyncLock(u);
            held.delete(u);
          }
        }
        for (const u of held) releaseUserSyncLock(u);
      }),
    );
  });
});
