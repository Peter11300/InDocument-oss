import { Prisma } from '@prisma/client';
import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';
import { updatePurchaseOrderSchema } from '@/lib/schemas/purchase-order';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { fromIsoDate, isoDate } from '@/lib/po/auto-due-date';
import { resolveOrCreateSupplier } from '@/lib/po/supplier-resolver';
import { serializePoAmounts, serializeItem, serializePayment } from '@/lib/po/serialize';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import {
  confirmDraftInTx,
  CONFIRM_DRAFT_ERRORS,
  type ConfirmDraftErrorCode,
} from '@/lib/po/confirm-draft';

export const GET = withAuth<{ id: string }>(async (_req, { db, params }) => {
  const po = await db.purchaseOrder.findFirst({
    where: { id: params.id },
    include: {
      supplier: true,
      items: true,
      payments: { orderBy: { paidAt: 'desc' } },
      attachments: true,
    },
  });

  if (!po) return notFound('找不到進貨單');

  return ok({
    ...serializePoAmounts(po),
    supplier: po.supplier,
    attachments: po.attachments,
    items: po.items.map(serializeItem),
    payments: po.payments.map(serializePayment),
  });
});

const RESTRICTED_AFTER_CONFIRM = [
  'supplierId',
  'supplierName',
  'orderDate',
  'taxRate',
  'taxIncluded',
  'items',
] as const;

export const PATCH = withAuth<{ id: string }>(async (req, { db, user, params }) => {
  const body = await req.json();
  const input = updatePurchaseOrderSchema.parse(body);

  const existing = await db.purchaseOrder.findFirst({
    where: { id: params.id },
    include: {
      items: true,
      supplier: { select: { name: true, paymentTermType: true, paymentTermDays: true } },
    },
  });
  if (!existing) return notFound('找不到進貨單');
  if (existing.voidedAt) return err('VOIDED', '已作廢的進貨單不可修改', 400);

  // DRAFT (手動草稿) 與 PENDING_REVIEW (OCR 自動建立) 都允許全欄位編輯
  const isDraft = existing.status === 'DRAFT' || existing.status === 'PENDING_REVIEW';

  // CONFIRMED 狀態：只允許部分欄位
  if (!isDraft) {
    for (const f of RESTRICTED_AFTER_CONFIRM) {
      if (input[f] !== undefined) {
        return err(
          'IMMUTABLE_FIELD',
          `已確認的進貨單不可修改 ${f}（如需大幅修改請作廢後重建）`,
          400,
        );
      }
    }
  }

  // 累積修改項
  const updateData: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};

  const setIfChanged = <K extends string>(key: K, oldV: unknown, newV: unknown) => {
    if (oldV !== newV) {
      before[key] = oldV;
      after[key] = newV;
    }
  };

  if (input.notes !== undefined && input.notes !== existing.notes) {
    setIfChanged('notes', existing.notes, input.notes);
    updateData.notes = input.notes;
  }
  if (input.dueDate) {
    const newDue = fromIsoDate(input.dueDate);
    // 比日期字串：DB 的 @db.Date 讀回是 T00:00Z，fromIsoDate 是 T12:00Z，比 getTime() 永遠不相等
    if (input.dueDate !== isoDate(existing.dueDate)) {
      setIfChanged('dueDate', isoDate(existing.dueDate), input.dueDate);
      updateData.dueDate = newDue;
    }
  }
  // 到期日是否手動：表單明講為準；沒講時，改了到期日就視為手動（確認草稿時保留，不再依付款條件重算）
  const dueDateManual =
    input.dueDateManual ?? (updateData.dueDate !== undefined ? true : existing.dueDateManual);
  if (dueDateManual !== existing.dueDateManual) {
    updateData.dueDateManual = dueDateManual;
  }
  if (input.invoiceNumber !== undefined && input.invoiceNumber !== existing.externalId) {
    setIfChanged('invoiceNumber', existing.externalId, input.invoiceNumber);
    updateData.externalId = input.invoiceNumber || null;
  }

  // 付款條件覆寫（CONFIRMED 後也可改，配合 dueDate）
  if (input.paymentTermType !== undefined && input.paymentTermType !== existing.paymentTermType) {
    setIfChanged('paymentTermType', existing.paymentTermType, input.paymentTermType);
    updateData.paymentTermType = input.paymentTermType;
  }
  if (input.paymentTermDays !== undefined && input.paymentTermDays !== existing.paymentTermDays) {
    setIfChanged('paymentTermDays', existing.paymentTermDays, input.paymentTermDays);
    updateData.paymentTermDays = input.paymentTermDays;
  }

  // DRAFT 才能進入下面
  if (isDraft) {
    if (input.orderDate) {
      const newDate = fromIsoDate(input.orderDate);
      if (input.orderDate !== isoDate(existing.orderDate)) {
        setIfChanged('orderDate', isoDate(existing.orderDate), input.orderDate);
        updateData.orderDate = newDate;
      }
    }

    // 解析 supplier
    if (input.supplierId || input.supplierName) {
      const newSupplier = await resolveOrCreateSupplier(db, user.id, {
        supplierId: input.supplierId,
        supplierName: input.supplierName,
      });
      if (newSupplier && newSupplier.id !== existing.supplierId) {
        setIfChanged('supplier', existing.supplier.name, newSupplier.name);
        updateData.supplierId = newSupplier.id;
      }
    }

    // 重算金額（若 items / tax 改變）
    if (input.items || input.taxRate !== undefined || input.taxIncluded !== undefined) {
      const itemsForCalc =
        input.items ??
        existing.items.map((it) => ({
          itemCode: it.itemCode ?? undefined,
          itemName: it.itemName,
          unit: it.unit,
          quantity: it.quantity.toString(),
          unitPrice: it.unitPrice.toString(),
          notes: it.notes ?? undefined,
        }));
      const taxRate = input.taxRate ?? existing.taxRate.toFixed(4);
      const taxIncluded = input.taxIncluded ?? existing.taxIncluded;
      const calc = computePurchaseOrderTotals({
        items: itemsForCalc,
        taxRate,
        taxIncluded,
      });

      setIfChanged('total', existing.total.toFixed(2), calc.total);

      Object.assign(updateData, {
        subtotal: calc.subtotal,
        taxAmount: calc.taxAmount,
        total: calc.total,
        taxRate,
        taxIncluded,
      });

      if (input.items) {
        setIfChanged('itemsCount', existing.items.length, input.items.length);
        updateData.items = {
          deleteMany: {},
          create: input.items.map((it, i) => ({
            itemCode: it.itemCode || null,
            itemName: it.itemName,
            unit: it.unit,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            amount: calc.itemAmounts[i],
            notes: it.notes,
          })),
        };
      }
    }

    const newTotal = Number(updateData.total ?? existing.total);
    // 草稿可以帶初始付款：總額不可改到比已付還低
    if (newTotal < Number(existing.paidAmount)) {
      return err('TOTAL_BELOW_PAID', `總額不可低於已付金額 ${existing.paidAmount.toFixed(2)} 元，請先刪除付款記錄`, 400);
    }
    if (input.confirmDraft && existing.status === 'DRAFT' && newTotal <= 0) {
      return err('ZERO_TOTAL', CONFIRM_DRAFT_ERRORS.ZERO_TOTAL.message, 400);
    }

    // 手動草稿（DRAFT）直接轉 CONFIRMED；自動建立的草稿（PENDING_REVIEW）在下方 transaction 內走 confirmDraft
    if (input.confirmDraft && existing.status === 'DRAFT') {
      setIfChanged('status', existing.status, 'CONFIRMED');
      updateData.status = 'CONFIRMED';
    }
  }

  const confirmPendingReview = input.confirmDraft === true && existing.status === 'PENDING_REVIEW';

  if (Object.keys(updateData).length === 0 && !confirmPendingReview) {
    return ok({ id: params.id, unchanged: true });
  }

  try {
    await unsafePrisma.$transaction(async (tx) => {
      if (Object.keys(updateData).length > 0) {
        // 帶上讀到的狀態：讀完到寫入之間若被確認／捨棄，不可把草稿欄位寫到已確認的單上
        try {
          await tx.purchaseOrder.update({
            where: {
              id: params.id,
              userId: user.id,
              status: existing.status,
              discardedAt: existing.discardedAt,
              // 草稿的總額是用剛才讀到的品項與稅別算的：期間被別人改過就不能寫，否則總額與品項對不起來
              ...(isDraft ? { updatedAt: existing.updatedAt } : {}),
            },
            data: updateData,
          });
        } catch (e) {
          // P2025：條件不再成立（剛被確認／捨棄／別人改過）
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
            throw new ConfirmDraftFailed('ALREADY_PROCESSED');
          }
          throw e;
        }
        await writeAuditLog(tx, {
          userId: user.id,
          action: 'PURCHASE_ORDER_UPDATED',
          entityType: 'PurchaseOrder',
          entityId: params.id,
          diff: JSON.parse(JSON.stringify({ before, after })),
        });
      }
      if (confirmPendingReview) {
        const result = await confirmDraftInTx(tx, { userId: user.id, poId: params.id });
        // 確認失敗 → 連同欄位修改一起 rollback，避免「存了一半」
        if (!result.ok) throw new ConfirmDraftFailed(result.code);
        setIfChanged('status', existing.status, 'CONFIRMED');
      }
    });
  } catch (e) {
    if (e instanceof ConfirmDraftFailed) {
      const info = CONFIRM_DRAFT_ERRORS[e.code];
      return err(e.code, info.message, info.status);
    }
    throw e;
  }

  return ok({ id: params.id, updated: true, diff: { before, after } });
});

class ConfirmDraftFailed extends Error {
  constructor(readonly code: ConfirmDraftErrorCode) {
    super(code);
  }
}
