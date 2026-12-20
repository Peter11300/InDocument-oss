/**
 * POST /api/drafts/[id]/confirm
 *
 * 把 OCR／Drive 自動建立的 PENDING_REVIEW 草稿確認為 CONFIRMED。
 * 欄位編輯走 PATCH /api/purchase-orders/[id]；確認邏輯（totals 重算、到期日、並發防護、audit）
 * 集中在 src/lib/po/confirm-draft.ts。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { confirmDraft, CONFIRM_DRAFT_ERRORS } from '@/lib/po/confirm-draft';
import { requestAuditMetadata } from '@/lib/api/request-metadata';

export const POST = withAuth<{ id: string }>(async (req, { user, params }) => {
  const result = await confirmDraft({
    userId: user.id,
    poId: params.id,
    auditMetadata: requestAuditMetadata(req),
  });
  if (!result.ok) {
    const e = CONFIRM_DRAFT_ERRORS[result.code];
    return err(result.code, e.message, e.status);
  }
  return ok({ id: result.id, status: 'CONFIRMED', total: result.total });
});
