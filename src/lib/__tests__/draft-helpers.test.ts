import { vi } from 'vitest';
const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('@/lib/scoped-prisma', () => ({ unsafePrisma: { $queryRaw: queryRaw } }));

import { beforeEach, describe, expect, it } from 'vitest';
import { draftDueDate } from '../po/draft-due-date';
import { itemCounts, orderCountsBySupplier } from '../po/counts';
import { requestAuditMetadata } from '../api/request-metadata';
import { writeAuditLogs } from '../audit-log';

beforeEach(() => {
  queryRaw.mockReset();
});

describe('draftDueDate', () => {
  const orderDate = new Date('2026-12-05T12:00:00Z');
  const due = async (supplier: object | null) => {
    const findFirst = vi.fn(async () => supplier);
    const d = await draftDueDate({ supplier: { findFirst } } as never, 'me', 's1', orderDate);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1', userId: 'me' } })); // 不可讀到別人的供應商
    return d.toISOString().slice(0, 10);
  };
  it('依供應商付款條件；自訂條件或找不到供應商時 = 進貨日', async () => {
    expect(await due({ paymentTermType: 'NET_DAYS', paymentTermDays: 30 })).toBe('2027-01-04');
    expect(await due({ paymentTermType: 'EOM_NET_DAYS', paymentTermDays: 0 })).toBe('2026-12-31');
    expect(await due({ paymentTermType: 'CUSTOM', paymentTermDays: 9 })).toBe('2026-12-05');
    expect(await due(null)).toBe('2026-12-05');
  });
});

describe('關聯筆數', () => {
  it('轉成 id → 筆數；沒有 id 時不查資料庫', async () => {
    queryRaw.mockResolvedValue([{ id: 'p1', n: 3 }]);
    expect(await itemCounts([])).toEqual(new Map());
    expect(queryRaw).not.toHaveBeenCalled();
    expect((await itemCounts(['p1', 'p2'])).get('p1')).toBe(3);
    expect((await orderCountsBySupplier('me')).get('p1')).toBe(3);
    expect(queryRaw.mock.calls[1]).toContain('me');
  });
});

describe('稽核紀錄', () => {
  it('批次一次寫完；空清單不送出', async () => {
    const createMany = vi.fn();
    const tx = { auditLog: { createMany } } as never;
    await writeAuditLogs(tx, []);
    expect(createMany).not.toHaveBeenCalled();
    const row = { userId: 'me', action: 'PAYMENT_CREATED' as const, entityType: 'Payment' as const, entityId: 'x', diff: { amount: '1' } };
    await writeAuditLogs(tx, [row, { ...row, entityId: 'y' }]);
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0].data.map((d: { entityId: string }) => d.entityId)).toEqual(['x', 'y']);
  });
  it('來源 IP 取代理鏈的第一個', () => {
    const req = new Request('http://x', { headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1', 'user-agent': 'UA' } });
    expect(requestAuditMetadata(req)).toEqual({ ip: '1.2.3.4', userAgent: 'UA' });
    expect(requestAuditMetadata(new Request('http://x'))).toEqual({ ip: '', userAgent: '' });
  });
});
