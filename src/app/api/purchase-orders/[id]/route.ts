import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';
import { updatePurchaseOrderSchema } from '@/lib/schemas/purchase-order';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { fromIsoDate, isoDate } from '@/lib/po/auto-due-date';
import { resolveOrCreateSupplier } from '@/lib/po/supplier-resolver';
import { serializePoAmounts, serializeItem, serializePayment } from '@/lib/po/serialize';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';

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
    if (newDue.getTime() !== existing.dueDate.getTime()) {
      setIfChanged('dueDate', isoDate(existing.dueDate), input.dueDate);
      updateData.dueDate = newDue;
    }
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
      if (newDate.getTime() !== existing.orderDate.getTime()) {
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

    if (input.confirmDraft) {
      setIfChanged('status', existing.status, 'CONFIRMED');
      updateData.status = 'CONFIRMED';
    }
  }

  if (Object.keys(updateData).length === 0) {
    return ok({ id: params.id, unchanged: true });
  }

  await unsafePrisma.$transaction(async (tx) => {
    await tx.purchaseOrder.update({
      where: { id: params.id, userId: user.id },
      data: updateData,
    });
    await writeAuditLog(tx, {
      userId: user.id,
      action: 'PURCHASE_ORDER_UPDATED',
      entityType: 'PurchaseOrder',
      entityId: params.id,
      diff: JSON.parse(JSON.stringify({ before, after })),
    });
  });

  return ok({ id: params.id, updated: true, diff: { before, after } });
});
