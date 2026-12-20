/**
 * 草稿確認的唯一出口：單張確認、批次確認、編輯頁 PATCH confirmDraft 都走這裡。
 *
 * 為什麼集中：
 *   - 到期日：OCR／Drive 建的草稿 dueDate 預設 = orderDate；確認時若使用者沒手動改過，
 *     依「PO 付款條件覆寫 ?? 供應商條件」重算，否則月結單一確認就變成今天到期。
 *   - 並發：用條件式更新（status=PENDING_REVIEW 且未捨棄）並檢查受影響列數，
 *     避免「同時確認兩次」或「確認與捨棄同時成功」讓帳款從看板消失。
 */

import { Prisma } from '@prisma/client';
import { computePurchaseOrderTotals, type CalcResult } from './totals';
import { computeAutoDueDate, isoDate } from './auto-due-date';
import { PLACEHOLDER_SUPPLIER_NAME } from '@/lib/drive/sync';
import { writeAuditLogs } from '@/lib/audit-log';
import { unsafePrisma } from '@/lib/scoped-prisma';

export type ConfirmDraftErrorCode =
  | 'NOT_FOUND'
  | 'NOT_PENDING_REVIEW'
  | 'ALREADY_DISCARDED'
  | 'SUPPLIER_NOT_SET'
  | 'ZERO_TOTAL'
  | 'ALREADY_PROCESSED';

export type ConfirmDraftResult =
  | { ok: true; id: string; total: string; dueDate: Date }
  | { ok: false; code: ConfirmDraftErrorCode };

export interface ConfirmDraftInput {
  userId: string;
  poId: string;
  auditMetadata?: Prisma.InputJsonValue;
}

type ConfirmDraftsInput = Omit<ConfirmDraftInput, 'poId'> & { poIds: string[] };

/**
 * 整批確認：不管幾張都是固定 4 句 SQL（鎖、讀、寫、稽核）。單張確認就是長度 1 的批次，規則只有這一份。
 * 每張各自判斷，某張不能確認不影響其他張。
 */
async function confirmDraftsInTx(
  tx: Prisma.TransactionClient,
  { userId, poIds, auditMetadata }: ConfirmDraftsInput,
): Promise<Map<string, ConfirmDraftResult>> {
  // 先鎖住：同時進行中的編輯（PATCH 改品項／到期日）commit 後才往下讀，
  // 避免用舊品項算總額、或蓋掉剛設定的手動到期日。依 id 排序，兩個重疊的批次才不會互等
  await tx.$queryRaw`
    SELECT id FROM "purchase_orders" WHERE id = ANY(${poIds}::text[]) AND "userId" = ${userId}
    ORDER BY id FOR UPDATE
  `;

  const pos = await tx.purchaseOrder.findMany({
    where: { id: { in: poIds }, userId },
    include: {
      items: { select: { quantity: true, unitPrice: true } },
      supplier: { select: { name: true, paymentTermType: true, paymentTermDays: true } },
    },
  });

  const results = new Map<string, ConfirmDraftResult>(poIds.map((id) => [id, { ok: false, code: 'NOT_FOUND' }]));
  const ready: Array<{ po: (typeof pos)[number]; totals: CalcResult; dueDate: Date }> = [];
  for (const po of pos) {
    const r = evaluate(po);
    if ('code' in r) results.set(po.id, { ok: false, code: r.code });
    else ready.push({ po, ...r });
  }
  if (ready.length === 0) return results;

  const updated = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE "purchase_orders" po
    SET status = 'CONFIRMED', "dueDate" = v.due, subtotal = v.subtotal, "taxAmount" = v.tax, total = v.total,
        "updatedAt" = ${new Date()}
    FROM unnest(
      ${ready.map((r) => r.po.id)}::text[],
      ${ready.map((r) => isoDate(r.dueDate))}::date[],
      ${ready.map((r) => r.totals.subtotal)}::numeric[],
      ${ready.map((r) => r.totals.taxAmount)}::numeric[],
      ${ready.map((r) => r.totals.total)}::numeric[]
    ) AS v(id, due, subtotal, tax, total)
    WHERE po.id = v.id AND po."userId" = ${userId} AND po.status = 'PENDING_REVIEW' AND po."discardedAt" IS NULL
    RETURNING po.id
  `;
  const confirmed = new Set(updated.map((u) => u.id));
  const written = ready.filter((r) => confirmed.has(r.po.id));
  for (const { po, totals, dueDate } of ready) {
    results.set(
      po.id,
      confirmed.has(po.id)
        ? { ok: true, id: po.id, total: totals.total, dueDate }
        : { ok: false, code: 'ALREADY_PROCESSED' },
    );
  }

  await writeAuditLogs(
    tx,
    written.map(({ po, totals, dueDate }) => ({
      userId,
      action: 'PURCHASE_ORDER_UPDATED' as const,
      entityType: 'PurchaseOrder',
      entityId: po.id,
      diff: {
        before: { status: 'PENDING_REVIEW', dueDate: isoDate(po.dueDate) },
        after: { status: 'CONFIRMED', total: totals.total, dueDate: isoDate(dueDate) },
      },
      ...(auditMetadata !== undefined ? { metadata: auditMetadata } : {}),
    })),
  );
  return results;
}

type DraftRow = Prisma.PurchaseOrderGetPayload<{
  include: {
    items: { select: { quantity: true; unitPrice: true } };
    supplier: { select: { name: true; paymentTermType: true; paymentTermDays: true } };
  };
}>;

/** 能不能確認；能的話確認後的總額與到期日 */
function evaluate(po: DraftRow): { code: ConfirmDraftErrorCode } | { totals: CalcResult; dueDate: Date } {
  if (po.status !== 'PENDING_REVIEW') return { code: 'NOT_PENDING_REVIEW' };
  if (po.discardedAt) return { code: 'ALREADY_DISCARDED' };
  if (po.supplier.name === PLACEHOLDER_SUPPLIER_NAME) return { code: 'SUPPLIER_NOT_SET' };

  const totals = computePurchaseOrderTotals({
    items: po.items.map((it) => ({ quantity: it.quantity.toString(), unitPrice: it.unitPrice.toString() })),
    taxRate: po.taxRate.toString(),
    taxIncluded: po.taxIncluded,
  });
  // 0 元單一確認就會被當成「已付清」，從應付帳款消失
  if (Number(totals.total) <= 0) return { code: 'ZERO_TOTAL' };

  // CUSTOM 條件算不出日期（null）→ 保留原值
  const dueDate = po.dueDateManual
    ? po.dueDate
    : computeAutoDueDate({
        orderDate: po.orderDate,
        paymentTermType: po.paymentTermType ?? po.supplier.paymentTermType,
        paymentTermDays: po.paymentTermDays ?? po.supplier.paymentTermDays,
      }) ?? po.dueDate;
  return { totals, dueDate };
}

/** 在既有 transaction 內確認草稿（PATCH 先改欄位、再確認，要同一個 transaction）。 */
export async function confirmDraftInTx(
  tx: Prisma.TransactionClient,
  { poId, ...rest }: ConfirmDraftInput,
): Promise<ConfirmDraftResult> {
  return (await confirmDraftsInTx(tx, { ...rest, poIds: [poId] })).get(poId)!;
}

export function confirmDraft(input: ConfirmDraftInput): Promise<ConfirmDraftResult> {
  return unsafePrisma.$transaction((tx) => confirmDraftInTx(tx, input));
}

export function confirmDrafts(input: ConfirmDraftsInput): Promise<Map<string, ConfirmDraftResult>> {
  return unsafePrisma.$transaction((tx) => confirmDraftsInTx(tx, input));
}

/** API 回應用：錯誤碼 → HTTP 狀態與中文訊息 */
export const CONFIRM_DRAFT_ERRORS: Record<ConfirmDraftErrorCode, { status: number; message: string }> = {
  NOT_FOUND: { status: 404, message: '找不到進貨單' },
  NOT_PENDING_REVIEW: { status: 400, message: '此進貨單不在待確認狀態，無法確認' },
  ALREADY_DISCARDED: { status: 400, message: '此單據已被捨棄' },
  SUPPLIER_NOT_SET: {
    status: 400,
    message: '請先設定正確的供應商再確認（OCR 自動建立的 placeholder 不可直接確認）',
  },
  ZERO_TOTAL: { status: 400, message: '進貨單總額不可為 0，請先補上品項與單價再確認' },
  ALREADY_PROCESSED: { status: 409, message: '此單據剛被其他操作修改、確認或捨棄，請重新整理' },
};
