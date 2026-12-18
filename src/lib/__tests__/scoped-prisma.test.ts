import { describe, it, expect } from 'vitest';
import {
  injectUserIdFilter,
  injectUserIdInData,
  injectRelationFilter,
  relationScopedFor,
} from '../scoped-prisma';

const USER_ID = 'usr_abc123';

describe('injectUserIdFilter', () => {
  it('空 args 補上 userId', () => {
    expect(injectUserIdFilter(undefined, USER_ID)).toEqual({
      where: { userId: USER_ID },
    });
  });

  it('保留既有 where 條件並加 userId', () => {
    expect(
      injectUserIdFilter({ where: { id: 'p1', voidedAt: null } }, USER_ID),
    ).toEqual({
      where: { id: 'p1', voidedAt: null, userId: USER_ID },
    });
  });

  it('保留 select / take 等其他 args', () => {
    const out = injectUserIdFilter(
      { where: { id: 'p1' }, take: 10, select: { id: true } },
      USER_ID,
    );
    expect(out.take).toBe(10);
    expect(out.select).toEqual({ id: true });
  });

  it('使用者送出 userId 會被覆寫成 ctx 的 userId（防越權）', () => {
    const out = injectUserIdFilter(
      { where: { userId: 'attacker_id', id: 'p1' } },
      USER_ID,
    );
    expect(out.where.userId).toBe(USER_ID);
  });
});

describe('injectUserIdInData', () => {
  it('create 時補上 userId', () => {
    expect(injectUserIdInData({ data: { name: 'Acme' } }, USER_ID)).toEqual({
      data: { name: 'Acme', userId: USER_ID },
    });
  });

  it('使用者送出 userId 會被覆寫', () => {
    const out = injectUserIdInData(
      { data: { name: 'Acme', userId: 'attacker_id' } },
      USER_ID,
    );
    expect(out.data.userId).toBe(USER_ID);
  });
});

describe('relationScopedFor', () => {
  it('PurchaseItem 透過 purchaseOrder relation 隔離', () => {
    expect(relationScopedFor('PurchaseItem')).toEqual({ relation: 'purchaseOrder' });
    expect(relationScopedFor('purchaseItem')).toEqual({ relation: 'purchaseOrder' });
  });

  it('其他 model 不在 relation-scoped 名單內', () => {
    expect(relationScopedFor('Supplier')).toBeNull();
    expect(relationScopedFor('User')).toBeNull();
  });
});

describe('injectRelationFilter (PurchaseItem 用)', () => {
  it('空 where 補上 purchaseOrder.userId', () => {
    expect(injectRelationFilter(undefined, 'purchaseOrder', USER_ID)).toEqual({
      where: { purchaseOrder: { userId: USER_ID } },
    });
  });

  it('既有 purchaseOrder filter 與 userId 合併（保留呼叫者條件）', () => {
    const out = injectRelationFilter(
      {
        where: {
          itemName: 'PE 塑膠粒',
          purchaseOrder: { voidedAt: null, orderDate: { gte: new Date('2026-01-01') } },
        },
      },
      'purchaseOrder',
      USER_ID,
    );
    expect(out.where.itemName).toBe('PE 塑膠粒');
    expect(out.where.purchaseOrder.userId).toBe(USER_ID);
    expect(out.where.purchaseOrder.voidedAt).toBeNull();
    expect(out.where.purchaseOrder.orderDate).toBeDefined();
  });

  it('呼叫者送進 purchaseOrder.userId 會被覆寫（防越權）', () => {
    const out = injectRelationFilter(
      { where: { purchaseOrder: { userId: 'attacker' } } },
      'purchaseOrder',
      USER_ID,
    );
    expect(out.where.purchaseOrder.userId).toBe(USER_ID);
  });

  it('保留 select / include 等其他 args', () => {
    const out = injectRelationFilter(
      {
        where: { itemName: 'X' },
        include: { purchaseOrder: { select: { orderDate: true } } },
        take: 50,
      },
      'purchaseOrder',
      USER_ID,
    );
    expect(out.include).toEqual({ purchaseOrder: { select: { orderDate: true } } });
    expect(out.take).toBe(50);
  });
});
