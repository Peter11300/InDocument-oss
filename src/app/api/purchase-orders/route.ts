import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import {
  createPurchaseOrderSchema,
  listPurchaseOrdersQuerySchema,
} from '@/lib/schemas/purchase-order';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { computeAutoDueDate, fromIsoDate } from '@/lib/po/auto-due-date';
import { nextOrderNumber } from '@/lib/po/order-number';
import { resolveOrCreateSupplier } from '@/lib/po/supplier-resolver';
import { serializePoAmounts } from '@/lib/po/serialize';
import { sumInitialPayments } from '@/lib/po/initial-payments';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { writeAuditLog } from '@/lib/audit-log';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const GET = withAuth(async (req, { db }) => {
  const url = new URL(req.url);
  const query = listPurchaseOrdersQuerySchema.parse(
    Object.fromEntries(url.searchParams.entries()),
  );
  const { page, pageSize, supplierId, status } = query;

  // 主列表顯示所有 status（DRAFT 草稿 / PENDING_REVIEW 待確認 / CONFIRMED 正式），
  // 排除 voided / soft-deleted。OCR 自動建立的 PENDING_REVIEW 也會在「待確認」tab 顯示，
  // /inbox/drafts 仍提供獨立 review 入口。
  const where = {
    ...(supplierId && { supplierId }),
    ...(status && { status }),
    voidedAt: null,
    discardedAt: null,
  };

  const [items, total] = await Promise.all([
    db.purchaseOrder.findMany({
      where,
      include: { supplier: { select: { name: true } } },
      orderBy: { dueDate: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.purchaseOrder.count({ where }),
  ]);

  return ok({
    items: items.map((po) => ({ ...serializePoAmounts(po), supplier: po.supplier })),
    page,
    pageSize,
    total,
  });
});

const createdInclude = { items: true, supplier: { select: { name: true } } } satisfies Prisma.PurchaseOrderInclude;

export const POST = withAuth(async (req, { db, user }) => {
  const rl = checkRateLimit(`po-create:${user.id}`, { limit: 60, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '建立進貨單過於頻繁，請稍候再試');
  }
  const body = await req.json();
  const input = createPurchaseOrderSchema.parse(body);

  // 1. 解析 / 自動建立 supplier
  const supplier = await resolveOrCreateSupplier(db, user.id, {
    supplierId: input.supplierId,
    supplierName: input.supplierName,
  });
  if (!supplier) return err('SUPPLIER_NOT_FOUND', '找不到供應商', 404);

  // 2. server 端重算金額（不信任 client）
  const calc = computePurchaseOrderTotals({
    items: input.items,
    taxRate: input.taxRate,
    taxIncluded: input.taxIncluded,
  });

  if (!input.asDraft && parseFloat(calc.total) <= 0) {
    return err('ZERO_TOTAL', '進貨單總額不可為 0，請確認單價與數量', 400);
  }

  const { total: paidSum, accepted } = sumInitialPayments(input.initialPayments);
  if (paidSum.gt(calc.total)) {
    return err('OVERPAY', '付款金額超過進貨單總額', 400, { total: calc.total, attempted: paidSum.toFixed(2) });
  }

  // 3. 付款條件快照：未傳則沿用廠商主檔
  const effectiveTermType = input.paymentTermType ?? supplier.paymentTermType;
  const effectiveTermDays = input.paymentTermDays ?? supplier.paymentTermDays;

  // 4. 到期日：client 傳了用 client 的；否則用「快照條件」算（不再只認廠商預設）
  const orderDate = fromIsoDate(input.orderDate);
  const dueDate = input.dueDate
    ? fromIsoDate(input.dueDate)
    : computeAutoDueDate({
        orderDate,
        paymentTermType: effectiveTermType,
        paymentTermDays: effectiveTermDays,
      }) ?? orderDate;

  // 供應商比編號：第一次送名稱、順便建了新供應商，重新整理後同一張單會改送編號
  const { clientRequestId, supplierId: _id, supplierName: _name, ...content } = input;
  const clientRequestHash = clientRequestId
    ? createHash('sha256').update(JSON.stringify([supplier.id, content])).digest('hex')
    : null;

  // 5. transaction：建 PO + 初始付款 + 更新 paidAmount
  const create = () => unsafePrisma.$transaction(async (tx) => {
    const orderNumber = await nextOrderNumber(tx, user.id, input.orderDate);
    const po = await tx.purchaseOrder.create({
      data: {
        userId: user.id,
        supplierId: supplier.id,
        orderNumber,
        externalId: input.invoiceNumber || null,
        orderDate,
        dueDate,
        status: input.asDraft ? 'DRAFT' : 'CONFIRMED',
        sourceType: 'MANUAL',
        subtotal: calc.subtotal,
        taxAmount: calc.taxAmount,
        total: calc.total,
        taxRate: input.taxRate,
        taxIncluded: input.taxIncluded,
        paymentTermType: effectiveTermType,
        paymentTermDays: effectiveTermDays,
        notes: input.notes,
        clientRequestId,
        clientRequestHash,
        items: {
          create: input.items.map((it, i) => ({
            itemCode: it.itemCode || null,
            itemName: it.itemName,
            unit: it.unit,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            amount: calc.itemAmounts[i],
            notes: it.notes,
          })),
        },
      },
      include: createdInclude,
    });

    for (const p of accepted) {
      await tx.payment.create({
        data: {
          userId: user.id,
          purchaseOrderId: po.id,
          amount: p.amount,
          paidAt: fromIsoDate(p.paidAt),
          paymentMethod: p.paymentMethod,
          notes: p.notes,
          clientRequestId: p.clientRequestId,
        },
      });
    }
    if (paidSum.gt(0)) {
      await tx.purchaseOrder.update({
        where: { id: po.id, userId: user.id },
        data: { paidAmount: paidSum.toFixed(2) },
      });
    }

    await writeAuditLog(tx, {
      userId: user.id,
      action: 'PURCHASE_ORDER_CREATED',
      entityType: 'PurchaseOrder',
      entityId: po.id,
      diff: {
        after: {
          orderNumber: po.orderNumber,
          supplierName: supplier.name,
          status: po.status,
          total: po.total.toString(),
          itemCount: input.items.length,
        },
      },
      metadata: extractRequestMetadata(req),
    });

    return po;
  });

  try {
    return ok({ ...serializePoAmounts(await create()), paidAmount: paidSum.toFixed(2) }, { status: 201 });
  } catch (e) {
    // 撞到任何唯一限制都先看是不是同一份表單重送：有填發票號碼時先撞到的是它，不能只認自己那條
    if (!clientRequestId || !(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    const existing = await db.purchaseOrder.findFirst({ where: { clientRequestId }, include: createdInclude });
    if (!existing) throw e;
    // 內容或狀態不同、已經作廢，都不能回成功：使用者會以為這次送出的存進去了
    if (existing.voidedAt || existing.clientRequestHash !== clientRequestHash) {
      const message = existing.voidedAt
        ? `這份表單建的進貨單（${existing.orderNumber}）已經作廢，這次送出的沒有存進去`
        : existing.status === 'DRAFT'
          ? `這份表單已經存成草稿（${existing.orderNumber}），這次送出的沒有存進去。要修改或確認，請開那張單`
          : `這份表單已經建好進貨單（${existing.orderNumber}），這次送出的沒有存進去`;
      return err('ALREADY_CREATED', message, 409, { id: existing.id });
    }
    return ok({ ...serializePoAmounts(existing), idempotent: true });
  }
});

function extractRequestMetadata(req: Request) {
  const ua = req.headers.get('user-agent') ?? '';
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    '';
  return { ip, userAgent: ua } as const;
}
