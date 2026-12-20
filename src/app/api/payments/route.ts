import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { createPaymentSchema } from '@/lib/schemas/payment';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import Decimal from 'decimal.js';

type LockedPoRow = {
  id: string;
  paidAmount: string;
  total: string;
  voidedAt: Date | null;
  status: string;
};

export const POST = withAuth(async (req, { user }) => {
  const rl = checkRateLimit(`payments-create:${user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '付款請求過於頻繁，請稍候再試');
  }
  const body = await req.json();
  const input = createPaymentSchema.parse(body);

  // Transaction：SELECT FOR UPDATE 鎖住 PO 列 → 檢查重送 → re-validate → 建 Payment → 更新 paidAmount
  const { payment, idempotent } = await unsafePrisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<LockedPoRow[]>`
      SELECT id, "paidAmount"::text AS "paidAmount", "total"::text AS "total", "voidedAt", status::text AS status
      FROM "purchase_orders"
      WHERE id = ${input.purchaseOrderId} AND "userId" = ${user.id}
      FOR UPDATE
    `;
    if (lockedRows.length === 0) {
      throw new ApiError('NOT_FOUND', '找不到進貨單', 404);
    }
    // 相同 clientRequestId 直接回原紀錄。要在鎖內查：連按兩下時兩個請求會同時通過鎖外的檢查
    const existing = await tx.payment.findFirst({
      where: { userId: user.id, clientRequestId: input.clientRequestId },
    });
    if (existing) {
      if (existing.purchaseOrderId !== input.purchaseOrderId) {
        throw new ApiError('DUPLICATE', '這個付款請求已用在另一張進貨單', 409);
      }
      return { payment: existing, idempotent: true };
    }

    const row = lockedRows[0];
    if (row.voidedAt) {
      throw new ApiError('PO_VOIDED', '進貨單已作廢，無法登記付款', 400);
    }
    if (row.status !== 'CONFIRMED') {
      throw new ApiError('PO_NOT_CONFIRMED', '進貨單尚未確認，無法登記付款', 400);
    }
    const newPaidAmount = new Decimal(row.paidAmount).plus(input.amount);
    if (newPaidAmount.gt(row.total)) {
      throw new ApiError('OVERPAY', '付款金額超過進貨單總額', 400, {
        total: row.total,
        paidAmount: row.paidAmount,
        attempted: input.amount,
      });
    }

    const payment = await tx.payment.create({
      data: {
        userId: user.id,
        purchaseOrderId: input.purchaseOrderId,
        amount: input.amount,
        paidAt: new Date(input.paidAt + 'T12:00:00Z'),
        paymentMethod: input.paymentMethod,
        notes: input.notes,
        clientRequestId: input.clientRequestId,
      },
    });
    await tx.purchaseOrder.update({
      where: { id: input.purchaseOrderId, userId: user.id },
      data: { paidAmount: newPaidAmount.toFixed(2) },
    });
    await writeAuditLog(tx, {
      userId: user.id,
      action: 'PAYMENT_CREATED',
      entityType: 'Payment',
      entityId: payment.id,
      diff: { amount: input.amount, purchaseOrderId: input.purchaseOrderId },
    });
    return { payment, idempotent: false };
  });

  return ok(
    {
      ...payment,
      amount: payment.amount.toFixed(2),
      ...(idempotent && { idempotent }),
    },
    { status: idempotent ? 200 : 201 },
  );
});
