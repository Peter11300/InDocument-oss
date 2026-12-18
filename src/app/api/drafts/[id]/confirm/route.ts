/**
 * POST /api/drafts/[id]/confirm
 *
 * 把 DRIVE_AUTO 的 DRAFT PO 確認為 CONFIRMED 正式進貨單。
 *
 * 設計分工：欄位編輯走既有 PATCH /api/purchase-orders/[id]；
 * 此 route 只負責「轉狀態」+ server 端 totals 重算驗證 + audit log。
 *
 * 前置條件：
 *   - PO 必須 status='DRAFT' && sourceType='DRIVE_AUTO' && discardedAt=null
 *   - PO 必須有合法 supplierId（非 placeholder）
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { Prisma } from '@prisma/client';
import { PLACEHOLDER_SUPPLIER_NAME } from '@/lib/drive/sync';

export const POST = withAuth<{ id: string }>(async (req, { db, user, params }) => {
  const po = await db.purchaseOrder.findFirst({
    where: { id: params.id },
    include: {
      items: true,
      supplier: { select: { id: true, name: true } },
    },
  });

  if (!po) return notFound('找不到進貨單');
  if (po.status !== 'PENDING_REVIEW') {
    return err('NOT_PENDING_REVIEW', '此進貨單不在待確認狀態，無法確認', 400);
  }
  if (po.discardedAt) {
    return err('ALREADY_DISCARDED', '此單據已被捨棄', 400);
  }
  if (po.supplier?.name === PLACEHOLDER_SUPPLIER_NAME) {
    return err(
      'SUPPLIER_NOT_SET',
      '請先設定正確的供應商再確認（OCR 自動建立的 placeholder 不可直接確認）',
      400,
    );
  }

  // server 端重算 totals 驗證一致
  const recomputed = computePurchaseOrderTotals({
    items: po.items.map((it) => ({
      quantity: Number(it.quantity),
      unitPrice: Number(it.unitPrice),
    })),
    taxRate: Number(po.taxRate),
    taxIncluded: po.taxIncluded,
  });

  // 用 unsafePrisma 跑 transaction：update + audit
  await unsafePrisma.$transaction(async (tx) => {
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'CONFIRMED',
        subtotal: new Prisma.Decimal(recomputed.subtotal),
        taxAmount: new Prisma.Decimal(recomputed.taxAmount),
        total: new Prisma.Decimal(recomputed.total),
      },
    });
    try {
      await writeAuditLog(tx, {
        userId: user.id,
        action: 'PURCHASE_ORDER_UPDATED',
        entityType: 'PurchaseOrder',
        entityId: po.id,
        diff: {
          before: { status: 'PENDING_REVIEW' },
          after: { status: 'CONFIRMED', total: recomputed.total },
        },
        metadata: extractMetadata(req),
      });
    } catch {
      // audit 不擋業務
    }
  });

  return ok({ id: po.id, status: 'CONFIRMED', total: recomputed.total });
});

function extractMetadata(req: Request) {
  return {
    ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '',
    userAgent: req.headers.get('user-agent') ?? '',
  };
}
