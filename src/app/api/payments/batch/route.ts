/**
 * 批次過帳：一次對多張 PO 建立「全額付款」紀錄。
 * 支援 idempotency（每張 PO 一個 clientRequestId）。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, ApiError } from '@/lib/api/response';
import { z } from 'zod';
import { isoDateString } from '@/lib/schemas/common';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLogs } from '@/lib/audit-log';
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
  paidAt: isoDateString,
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
  const ids = [...new Set(input.items.map((it) => it.purchaseOrderId))];

  // 不管幾張都是固定 5 句 SQL：鎖、查重送、寫付款、更新已付、稽核
  const created = await unsafePrisma.$transaction(async (tx) => {
    // 依 id 排序加鎖，避免兩個重疊的批次請求互相等待造成 deadlock
    const lockedRows = await tx.$queryRaw<LockedPoRow[]>`
      SELECT id, "paidAmount"::text AS "paidAmount", "total"::text AS "total", "voidedAt", status::text AS status
      FROM "purchase_orders"
      WHERE id = ANY(${ids}::text[]) AND "userId" = ${user.id}
      ORDER BY id
      FOR UPDATE
    `;
    const rows = new Map(lockedRows.map((r) => [r.id, r]));
    const replays = await tx.payment.findMany({
      where: { userId: user.id, clientRequestId: { in: input.items.map((it) => it.clientRequestId) } },
      select: { id: true, purchaseOrderId: true, clientRequestId: true },
    });
    const replayByKey = new Map(replays.map((p) => [p.clientRequestId, p]));

    const result: { purchaseOrderId: string; paymentId: string; idempotent: boolean }[] = [];
    const toPay = new Map<string, { clientRequestId: string; amount: string }>();
    for (const { purchaseOrderId, clientRequestId } of input.items) {
      const row = rows.get(purchaseOrderId);
      if (!row) {
        throw new ApiError('PARTIAL_NOT_FOUND', '部分進貨單不存在或無權限', 404, { purchaseOrderId });
      }
      if (row.voidedAt) {
        throw new ApiError('PO_VOIDED', `進貨單 ${purchaseOrderId} 已作廢`, 400);
      }
      if (row.status !== 'CONFIRMED') {
        throw new ApiError('PO_NOT_CONFIRMED', `進貨單 ${purchaseOrderId} 尚未確認，無法過帳`, 400);
      }
      const replay = replayByKey.get(clientRequestId);
      if (replay) {
        if (replay.purchaseOrderId !== purchaseOrderId) {
          throw new ApiError('DUPLICATE', '這個付款請求已用在另一張進貨單', 409);
        }
        result.push({ purchaseOrderId, paymentId: replay.id, idempotent: true });
        continue;
      }
      const remaining = new Decimal(row.total).minus(row.paidAmount);
      if (remaining.lte(0) || toPay.has(purchaseOrderId)) continue; // 已付清，或同一張重複列
      toPay.set(purchaseOrderId, { clientRequestId, amount: remaining.toFixed(2) });
    }
    if (toPay.size === 0) return result;

    const payments = await tx.payment.createManyAndReturn({
      data: [...toPay].map(([purchaseOrderId, p]) => ({
        userId: user.id,
        purchaseOrderId,
        amount: p.amount,
        paidAt,
        paymentMethod: input.paymentMethod,
        clientRequestId: p.clientRequestId,
      })),
      select: { id: true, purchaseOrderId: true, amount: true },
    });
    // 列都在鎖內，且每筆付款剛好是 total − paidAmount，所以付完就是 total
    await tx.$executeRaw`
      UPDATE "purchase_orders" SET "paidAmount" = total, "updatedAt" = ${new Date()}
      WHERE id = ANY(${[...toPay.keys()]}::text[]) AND "userId" = ${user.id}
    `;
    await writeAuditLogs(
      tx,
      payments.map((p) => ({
        userId: user.id,
        action: 'PAYMENT_CREATED' as const,
        entityType: 'Payment',
        entityId: p.id,
        diff: { amount: p.amount.toFixed(2), purchaseOrderId: p.purchaseOrderId, batchPost: true },
      })),
    );
    return [
      ...result,
      ...payments.map((p) => ({ purchaseOrderId: p.purchaseOrderId, paymentId: p.id, idempotent: false })),
    ];
  });

  return ok({ created, count: created.length });
});
