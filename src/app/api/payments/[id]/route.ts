import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';

export const DELETE = withAuth<{ id: string }>(async (_req, { db, user, params }) => {
  const payment = await db.payment.findFirst({
    where: { id: params.id },
  });
  if (!payment) throw new ApiError('NOT_FOUND', '找不到付款記錄', 404);

  await unsafePrisma.$transaction(async (tx) => {
    // 先鎖進貨單（與登記付款、作廢同一個順序）再刪付款：
    // 兩筆同時刪除時，各自讀舊的 paidAmount 再寫回會少扣一筆
    await tx.$queryRaw`
      SELECT id FROM "purchase_orders"
      WHERE id = ${payment.purchaseOrderId} AND "userId" = ${user.id}
      FOR UPDATE
    `;
    const { count } = await tx.payment.deleteMany({ where: { id: params.id, userId: user.id } });
    // 等鎖期間被別人刪掉，或整張單被作廢
    if (count === 0) throw new ApiError('NOT_FOUND', '找不到付款記錄', 404);
    await tx.purchaseOrder.update({
      where: { id: payment.purchaseOrderId, userId: user.id },
      data: { paidAmount: { decrement: payment.amount } },
    });
    await writeAuditLog(tx, {
      userId: user.id,
      action: 'PAYMENT_DELETED',
      entityType: 'Payment',
      entityId: params.id,
      diff: {
        deleted: {
          amount: payment.amount.toString(),
          purchaseOrderId: payment.purchaseOrderId,
        },
      },
    });
  });

  return ok({ id: params.id, deleted: true });
});
