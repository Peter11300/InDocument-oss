/**
 * 進貨單號產生：P-YYYYMMDD-NNN
 * 依 user 範圍每日序號遞增。
 *
 * 並發保護：
 *   在既有 transaction 內以 PostgreSQL `pg_advisory_xact_lock` 依 (userId, dayPrefix) 序列化，
 *   避免同一帳號多視窗或手動建單 + OCR 同時撞單號。
 *   `pg_advisory_xact_lock` 綁定 transaction 生命週期，COMMIT / ROLLBACK 自動釋放，
 *   不會發生 Prisma connection pool session lock 洩漏。
 */

import type { Prisma, PrismaClient } from '@prisma/client';

export async function nextOrderNumber(
  tx: Prisma.TransactionClient | PrismaClient,
  userId: string,
  orderDateIso: string,
): Promise<string> {
  const dateStr = orderDateIso.replace(/-/g, '');
  const dayPrefix = `P-${dateStr}-`;

  // 實機 PostgreSQL transaction 內加交易級鎖；單元測試 mock 無 $executeRaw 時自動跳過
  if ('$executeRaw' in tx && typeof tx.$executeRaw === 'function') {
    const lockKey = `${userId}:${dayPrefix}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
  }

  // 取回當天的單號後用「數字」比大小：字串排序時 999 > 1000，第 1001 張起會一直撞號
  const sameDay = await tx.purchaseOrder.findMany({
    where: { userId, orderNumber: { startsWith: dayPrefix } },
    select: { orderNumber: true },
  });
  const lastSeq = sameDay.reduce((max, { orderNumber }) => {
    const seq = Number(orderNumber?.slice(dayPrefix.length));
    return Number.isInteger(seq) && seq > max ? seq : max;
  }, 0);
  return `${dayPrefix}${String(lastSeq + 1).padStart(3, '0')}`;
}
