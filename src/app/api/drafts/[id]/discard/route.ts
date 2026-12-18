/**
 * POST /api/drafts/[id]/discard
 *
 * Soft delete DRAFT PO：設 discardedAt，30 天後 cron hard delete + 清 MinIO 物件。
 *
 * 限制：
 *   - 必須 status='DRAFT' (CONFIRMED 不能用此 route，要走作廢流程)
 *   - 必須 sourceType='DRIVE_AUTO'（避免誤刪手動建立的 DRAFT）
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';

export const POST = withAuth<{ id: string }>(async (_req, { db, params }) => {
  const po = await db.purchaseOrder.findFirst({
    where: { id: params.id },
    select: { id: true, status: true, sourceType: true, discardedAt: true },
  });
  if (!po) return notFound('找不到進貨單');

  if (po.status !== 'PENDING_REVIEW' || (po.sourceType !== 'DRIVE_AUTO' && po.sourceType !== 'OCR')) {
    return err('NOT_DISCARDABLE', '只能捨棄 OCR 自動建立的待確認單據', 400);
  }
  if (po.discardedAt) {
    return err('ALREADY_DISCARDED', '已捨棄', 400);
  }

  await db.purchaseOrder.update({
    where: { id: po.id },
    data: { discardedAt: new Date() },
  });

  return ok({ id: po.id, discardedAt: new Date().toISOString() });
});
