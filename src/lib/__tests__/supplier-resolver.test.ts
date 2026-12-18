import { describe, it, expect, vi } from 'vitest';
import { resolveOrCreateSupplier } from '../po/supplier-resolver';

function makeMockDb(opts: {
  byId?: any;
  byName?: any;
}) {
  return {
    supplier: {
      findFirst: vi.fn(async ({ where }: any) => {
        if (where.id !== undefined) return opts.byId ?? null;
        if (where.name !== undefined) return opts.byName ?? null;
        return null;
      }),
      create: vi.fn(async ({ data }: any) => ({
        id: 'new-supplier-id',
        ...data,
      })),
    },
  } as any;
}

describe('resolveOrCreateSupplier', () => {
  it('給 supplierId → findFirst by id', async () => {
    const db = makeMockDb({ byId: { id: 'sup_1', name: 'X' } });
    const r = await resolveOrCreateSupplier(db, 'usr_1', { supplierId: 'sup_1' });
    expect(r?.id).toBe('sup_1');
    expect(db.supplier.findFirst).toHaveBeenCalledWith({ where: { id: 'sup_1' } });
    expect(db.supplier.create).not.toHaveBeenCalled();
  });

  it('給 supplierId 但 scope 找不到 → null', async () => {
    const db = makeMockDb({});
    const r = await resolveOrCreateSupplier(db, 'usr_1', { supplierId: 'sup_x' });
    expect(r).toBeNull();
  });

  it('給 supplierName 且已存在 → 回既有，不 create', async () => {
    const db = makeMockDb({ byName: { id: 'sup_1', name: '阿里' } });
    const r = await resolveOrCreateSupplier(db, 'usr_1', { supplierName: '阿里' });
    expect(r?.id).toBe('sup_1');
    expect(db.supplier.create).not.toHaveBeenCalled();
  });

  it('給 supplierName 不存在 → 自動建立 CASH 預設', async () => {
    const db = makeMockDb({});
    const r = await resolveOrCreateSupplier(db, 'usr_1', { supplierName: '新廠商' });
    expect(r?.name).toBe('新廠商');
    expect(db.supplier.create).toHaveBeenCalledWith({
      data: {
        userId: 'usr_1',
        name: '新廠商',
        paymentTermType: 'CASH',
        paymentTermDays: 0,
      },
    });
  });

  it('supplierName 前後空白被 trim', async () => {
    const db = makeMockDb({});
    await resolveOrCreateSupplier(db, 'usr_1', { supplierName: '  空白廠商  ' });
    expect(db.supplier.findFirst).toHaveBeenCalledWith({
      where: { name: '空白廠商' },
    });
    expect(db.supplier.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: '空白廠商' }),
    });
  });

  it('兩個都沒給 → null', async () => {
    const db = makeMockDb({});
    const r = await resolveOrCreateSupplier(db, 'usr_1', {});
    expect(r).toBeNull();
    expect(db.supplier.findFirst).not.toHaveBeenCalled();
    expect(db.supplier.create).not.toHaveBeenCalled();
  });

  it('supplierId 優先於 supplierName（同時給兩個時）', async () => {
    const db = makeMockDb({ byId: { id: 'sup_1', name: 'A' } });
    await resolveOrCreateSupplier(db, 'usr_1', {
      supplierId: 'sup_1',
      supplierName: '不該用這個',
    });
    expect(db.supplier.findFirst).toHaveBeenCalledTimes(1);
    expect(db.supplier.findFirst).toHaveBeenCalledWith({ where: { id: 'sup_1' } });
  });
});
