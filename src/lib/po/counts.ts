/**
 * 關聯筆數。不要用 Prisma 的 `include: { _count }` 配 findMany：
 * Prisma 5 會展開成「整張子表 GROUP BY 再 JOIN」，不管這一頁有幾筆，都掃過所有租戶的資料。
 * 這裡先有 id 清單再算，只碰到這幾筆的索引。
 */
import { unsafePrisma } from '@/lib/scoped-prisma';

const toMap = (rows: Array<{ id: string; n: number }>) => new Map(rows.map((r) => [r.id, r.n]));

/** 進貨單 id → 明細筆數（呼叫端傳入的 id 必須已確認屬於目前使用者） */
export async function itemCounts(poIds: string[]): Promise<Map<string, number>> {
  if (poIds.length === 0) return new Map();
  return toMap(await unsafePrisma.$queryRaw`
    SELECT "purchaseOrderId" AS id, COUNT(*)::int AS n FROM "purchase_items"
    WHERE "purchaseOrderId" = ANY(${poIds}::text[]) GROUP BY 1
  `);
}

/** 供應商 id → 進貨單張數 */
export async function orderCountsBySupplier(userId: string): Promise<Map<string, number>> {
  return toMap(await unsafePrisma.$queryRaw`
    SELECT "supplierId" AS id, COUNT(*)::int AS n FROM "purchase_orders" WHERE "userId" = ${userId} GROUP BY 1
  `);
}
