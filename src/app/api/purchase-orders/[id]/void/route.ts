import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { voidPurchaseOrderSchema } from '@/lib/schemas/purchase-order';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog, writeAuditLogs } from '@/lib/audit-log';

export const POST = withAuth<{ id: string }>(async (req, { user, params }) => {
  const body = await req.json().catch(() => ({}));
  const input = voidPurchaseOrderSchema.parse(body);

  const now = new Date();
  // 讀付款清單要在鎖內：鎖外讀的話，讀完到作廢之間新增的付款會留在作廢單上
  const deletedPayments = await unsafePrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "purchase_orders" WHERE id = ${params.id} AND "userId" = ${user.id} FOR UPDATE`;
    const po = await tx.purchaseOrder.findFirst({
      where: { id: params.id, userId: user.id },
      select: {
        id: true,
        voidedAt: true,
        total: true,
        paidAmount: true,
        payments: { select: { id: true, amount: true, paidAt: true } },
      },
    });
    if (!po) throw new ApiError('NOT_FOUND', '找不到進貨單', 404);
    if (po.voidedAt) throw new ApiError('ALREADY_VOIDED', '此進貨單已作廢', 400);

    // 已有付款紀錄：要求前端二次確認，避免「廢單後 paidAmount 還掛著」造成報表錯亂
    if (po.payments.length > 0 && !input.confirmDeletePayments) {
      throw new ApiError(
        'HAS_PAYMENTS',
        `此進貨單已有 ${po.payments.length} 筆付款記錄（共 ${po.paidAmount.toString()} 元）。作廢將同步刪除這些付款並寫入審計日誌，請再次確認。`,
        409,
        {
          paymentCount: po.payments.length,
          paidAmount: po.paidAmount.toString(),
        },
      );
    }

    // 同步刪除既有 Payment 並寫 AuditLog（每筆獨立 PAYMENT_DELETED + 整體 PURCHASE_ORDER_VOIDED）
    await tx.payment.deleteMany({ where: { purchaseOrderId: params.id, userId: user.id } });
    await writeAuditLogs(
      tx,
      po.payments.map((p) => ({
        userId: user.id,
        action: 'PAYMENT_DELETED' as const,
        entityType: 'Payment',
        entityId: p.id,
        diff: {
          deleted: { amount: p.amount.toString(), purchaseOrderId: params.id },
          reason: 'PURCHASE_ORDER_VOIDED',
        },
      })),
    );
    await tx.purchaseOrder.update({
      where: { id: params.id, userId: user.id },
      data: {
        voidedAt: now,
        voidedReason: input.voidedReason,
        status: 'CANCELLED',
        // PO 已廢，paidAmount 歸零避免聚合報表錯算
        paidAmount: 0,
      },
    });
    await writeAuditLog(tx, {
      userId: user.id,
      action: 'PURCHASE_ORDER_VOIDED',
      entityType: 'PurchaseOrder',
      entityId: params.id,
      diff: {
        before: {
          voidedAt: null,
          paidAmount: po.paidAmount.toString(),
          paymentCount: po.payments.length,
        },
        after: {
          voidedAt: now.toISOString(),
          voidedReason: input.voidedReason,
          paidAmount: '0.00',
          paymentCount: 0,
        },
      },
    });
    return po.payments.length;
  });

  return ok({
    id: params.id,
    voidedAt: now.toISOString(),
    deletedPayments,
  });
});
