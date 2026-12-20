/**
 * POST /api/drafts/[id]/discard
 *
 * Soft delete 自動建立的草稿：設 discardedAt。（30 天後 hard delete + 清 MinIO 尚未實作，見 docs/TECH_DEBT.md）
 *
 * 限制：
 *   - 必須 status='PENDING_REVIEW'（CONFIRMED 要走作廢流程）
 *   - 必須是自動建立的來源（AUTO_DRAFT_SOURCES），避免誤刪手動建立的草稿
 *   - 條件式更新：與確認同時發生時只會有一個成功
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';
import { AUTO_DRAFT_SOURCES } from '@/lib/po/draft-sources';

export const POST = withAuth<{ id: string }>(async (_req, { db, params }) => {
  const po = await db.purchaseOrder.findFirst({
    where: { id: params.id },
    select: { id: true, status: true, sourceType: true, discardedAt: true },
  });
  if (!po) return notFound('找不到進貨單');

  if (po.status !== 'PENDING_REVIEW' || !AUTO_DRAFT_SOURCES.includes(po.sourceType)) {
    return err('NOT_DISCARDABLE', '只能捨棄 OCR 自動建立的待確認單據', 400);
  }
  if (po.discardedAt) {
    return err('ALREADY_DISCARDED', '已捨棄', 400);
  }

  const discardedAt = new Date();
  const { count } = await db.purchaseOrder.updateMany({
    where: { id: po.id, status: 'PENDING_REVIEW', discardedAt: null },
    data: { discardedAt },
  });
  if (count === 0) {
    return err('ALREADY_PROCESSED', '此單據剛被其他操作確認或捨棄，請重新整理', 409);
  }

  return ok({ id: po.id, discardedAt: discardedAt.toISOString() });
});
