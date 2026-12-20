import type { Prisma, PrismaClient } from '@prisma/client';
import { computeAutoDueDate } from './auto-due-date';

/**
 * 自動建立草稿時的到期日：依供應商付款條件計算；CUSTOM（算不出來）或找不到供應商時 = 進貨日。
 * 確認草稿時會再依「PO 覆寫 ?? 供應商」重算一次（confirm-draft.ts），這裡只是讓收件匣與通知先顯示正確日期。
 */
export async function draftDueDate(
  db: Prisma.TransactionClient | PrismaClient,
  userId: string,
  supplierId: string,
  orderDate: Date,
): Promise<Date> {
  const supplier = await db.supplier.findFirst({
    where: { id: supplierId, userId },
    select: { paymentTermType: true, paymentTermDays: true },
  });
  if (!supplier) return orderDate;
  return (
    computeAutoDueDate({
      orderDate,
      paymentTermType: supplier.paymentTermType,
      paymentTermDays: supplier.paymentTermDays,
    }) ?? orderDate
  );
}
