/**
 * 統一處理「給 supplierId / supplierName 二選一，找不到就建」邏輯。
 * POST 與 PATCH 共用。
 */

import type { ScopedPrisma } from '@/lib/scoped-prisma';
import type { Supplier } from '@prisma/client';

export type SupplierResolverInput = {
  supplierId?: string;
  supplierName?: string;
};

export async function resolveOrCreateSupplier(
  db: ScopedPrisma,
  userId: string,
  input: SupplierResolverInput,
): Promise<Supplier | null> {
  if (input.supplierId) {
    return db.supplier.findFirst({ where: { id: input.supplierId } });
  }
  if (input.supplierName) {
    const name = input.supplierName.trim();
    const existing = await db.supplier.findFirst({ where: { name } });
    if (existing) return existing;
    return db.supplier.create({
      data: {
        userId,
        name,
        paymentTermType: 'CASH',
        paymentTermDays: 0,
      },
    });
  }
  return null;
}
