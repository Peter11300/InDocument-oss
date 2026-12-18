/**
 * 批次過帳：一次對多張 PO 建立「全額付款」紀錄。
 * 支援 idempotency（每張 PO 一個 clientRequestId）。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { z } from 'zod';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import Decimal from 'decimal.js';

const batchPostSchema = z.object({
  items: z
    .array(
      z.object({
        purchaseOrderId: z.string().cuid(),
        clientRequestId: z.string().min(8).max(128),
      }),
    )
    .min(1)
    .max(50),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.string().max(50).optional(),
});

type LockedPoRow = {
  id: string;
  paidAmount: string;
  total: string;
  voidedAt: Date | null;
  status: string;
};

export const POST = withAuth(async (req, { user }) => {
  const rl = checkRateLimit(`payments-batch:${user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '批次過帳請求過於頻繁，請稍候再試');
  }
  const body = await req.json();
  const input = batchPostSchema.parse(body);

  const paidAt = new Date(input.paidAt + 'T12:00:00Z');
  const created: { purchaseOrderId: string; paymentId: string; idempotent: boolean }[] = [];

  // 依 purchaseOrderId 排序再逐筆加鎖，避免兩個重疊的批次請求互相等待造成 deadlock
  const sortedItems = [...input.items].sort((a, b) =>
    a.purchaseOrderId.localeCompare(b.purchaseOrderId),
  );

  // 整批包在一個 transaction：每筆 SELECT FOR UPDATE 鎖列，避免並發 over-pay
  await unsafePrisma.$transaction(async (tx) => {
    for (const it of sortedItems) {
      const lockedRows = await tx.$queryRaw<LockedPoRow[]>`
        SELECT id, "paidAmount"::text AS "paidAmount", "total"::text AS "total", "voidedAt", status::text AS status
        FROM "purchase_orders"
        WHERE id = ${it.purchaseOrderId} AND "userId" = ${user.id}
        FOR UPDATE
      `;
      if (lockedRows.length === 0) {
        throw new ApiError('PARTIAL_NOT_FOUND', '部分進貨單不存在或無權限', 404, {
          purchaseOrderId: it.purchaseOrderId,
        });
      }
      const row = lockedRows[0];
      if (row.voidedAt) {
        throw new ApiError('PO_VOIDED', `進貨單 ${it.purchaseOrderId} 已作廢`, 400);
      }
      if (row.status !== 'CONFIRMED') {
        throw new ApiError('PO_NOT_CONFIRMED', `進貨單 ${it.purchaseOrderId} 尚未確認，無法過帳`, 400);
      }
      const total = new Decimal(row.total);
      const remaining = total.minus(row.paidAmount);
      if (remaining.lte(0)) {
        // 已付清，跳過
        continue;
      }

      // Idempotency
      const existing = await tx.payment.findFirst({
        where: { userId: user.id, clientRequestId: it.clientRequestId },
      });
      if (existing) {
        created.push({
          purchaseOrderId: it.purchaseOrderId,
          paymentId: existing.id,
          idempotent: true,
        });
        continue;
      }

      const payment = await tx.payment.create({
        data: {
          userId: user.id,
          purchaseOrderId: it.purchaseOrderId,
          amount: remaining.toFixed(2),
          paidAt,
          paymentMethod: input.paymentMethod,
          clientRequestId: it.clientRequestId,
        },
      });
      await tx.purchaseOrder.update({
        where: { id: it.purchaseOrderId, userId: user.id },
        data: { paidAmount: total.toFixed(2) },
      });
      await writeAuditLog(tx, {
        userId: user.id,
        action: 'PAYMENT_CREATED',
        entityType: 'Payment',
        entityId: payment.id,
        diff: {
          amount: remaining.toFixed(2),
          purchaseOrderId: it.purchaseOrderId,
          batchPost: true,
        },
      });
      created.push({
        purchaseOrderId: it.purchaseOrderId,
        paymentId: payment.id,
        idempotent: false,
      });
    }
  });

  return ok({ created, count: created.length });
});
