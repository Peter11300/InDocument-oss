/**
 * POST /api/drafts/batch-confirm
 *
 * 一次確認多筆草稿（限 ≤ 50 筆），整批一個 transaction，每筆各自判斷能不能確認。
 *
 * Body: { ids: string[] }
 * 回應：每筆獨立結果 [{ id, status: 'confirmed' | 'failed', error?, total? }]
 */

import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import {
  confirmDraft,
  confirmDrafts,
  type ConfirmDraftErrorCode,
  type ConfirmDraftResult,
} from '@/lib/po/confirm-draft';
import { requestAuditMetadata } from '@/lib/api/request-metadata';

const BodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(50),
});

type ItemResult = {
  id: string;
  status: 'confirmed' | 'failed';
  error?: string;
  total?: string;
};

/** 沿用既有回應碼：找不到／不在待確認／已捨棄都合併為 NOT_FOUND_OR_NOT_PENDING */
function batchErrorCode(code: ConfirmDraftErrorCode): string {
  return code === 'SUPPLIER_NOT_SET' || code === 'ZERO_TOTAL' || code === 'ALREADY_PROCESSED'
    ? code
    : 'NOT_FOUND_OR_NOT_PENDING';
}

export const POST = withAuth(async (req, { user }) => {
  const { ids } = BodySchema.parse(await req.json());
  const auditMetadata = requestAuditMetadata(req);

  let outcomes: Map<string, ConfirmDraftResult | null>;
  try {
    outcomes = await confirmDrafts({ userId: user.id, poIds: [...new Set(ids)], auditMetadata });
  } catch (e) {
    // 某一張寫不進去（例如金額超出欄位上限）會讓整批 rollback：退回逐張處理，其他張照常確認
    console.error('[batch-confirm] 整批失敗，改逐張', e);
    outcomes = new Map();
    for (const id of new Set(ids)) {
      outcomes.set(
        id,
        await confirmDraft({ userId: user.id, poId: id, auditMetadata }).catch((err) => {
          // 不把內部錯誤（SQL、欄位名）回給瀏覽器；原始錯誤只留 server log
          console.error('[batch-confirm]', id, err);
          return null;
        }),
      );
    }
  }

  const results: ItemResult[] = ids.map((id, i) => {
    if (ids.indexOf(id) < i) return { id, status: 'failed', error: 'NOT_FOUND_OR_NOT_PENDING' }; // 同一張重複列
    const r = outcomes.get(id);
    if (!r) return { id, status: 'failed', error: 'INTERNAL_ERROR' };
    return r.ok
      ? { id, status: 'confirmed', total: r.total }
      : { id, status: 'failed', error: batchErrorCode(r.code) };
  });

  return ok({
    total: results.length,
    confirmed: results.filter((r) => r.status === 'confirmed').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  });
});
