import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import Decimal from 'decimal.js';

export const DELETE = withAuth<{ id: string }>(async (_req, { db, user, params }) => {
  const payment = await db.payment.findFirst({
    where: { id: params.id },
  });
  if (!payment) throw new ApiError('NOT_FOUND', '找不到付款記錄', 404);

  await unsafePrisma.$transaction(async (tx) => {
    // 從 PO 回沖 paidAmount —— 必須帶 userId，避免裸 prisma 跨租戶讀取
    const po = await tx.purchaseOrder.findFirst({
      where: { id: payment.purchaseOrderId, userId: user.id },
      select: { paidAmount: true },
    });
    if (!po) {
      throw new ApiError('NOT_FOUND', '進貨單不存在或無權限', 404);
    }
    const newPaidAmount = new Decimal(po.paidAmount).minus(payment.amount);
    await tx.purchaseOrder.update({
      where: { id: payment.purchaseOrderId, userId: user.id },
      data: { paidAmount: newPaidAmount.toFixed(2) },
    });
    await tx.payment.delete({ where: { id: params.id, userId: user.id } });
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
