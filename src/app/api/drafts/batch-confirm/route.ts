/**
 * POST /api/drafts/batch-confirm
 *
 * 一次確認多筆 DRAFT PO（限 ≤ 50 筆）。
 *
 * Body: { ids: string[] }
 * 回應：每筆獨立結果 [{ id, status: 'confirmed' | 'failed', error? }]
 */

import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { Prisma } from '@prisma/client';
import { PLACEHOLDER_SUPPLIER_NAME } from '@/lib/drive/sync';

const BodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(50),
});

type ItemResult = {
  id: string;
  status: 'confirmed' | 'failed';
  error?: string;
  total?: string;
};

export const POST = withAuth(async (req, { db, user }) => {
  const body = await req.json();
  const { ids } = BodySchema.parse(body);

  const pos = await db.purchaseOrder.findMany({
    where: { id: { in: ids }, status: 'PENDING_REVIEW', discardedAt: null },
    include: {
      items: true,
      supplier: { select: { name: true } },
    },
  });
  const poMap = new Map(pos.map((p) => [p.id, p]));

  const results: ItemResult[] = [];
  for (const id of ids) {
    const po = poMap.get(id);
    if (!po) {
      results.push({ id, status: 'failed', error: 'NOT_FOUND_OR_NOT_PENDING' });
      continue;
    }
    if (po.supplier?.name === PLACEHOLDER_SUPPLIER_NAME) {
      results.push({ id, status: 'failed', error: 'SUPPLIER_NOT_SET' });
      continue;
    }

    const recomputed = computePurchaseOrderTotals({
      items: po.items.map((it) => ({
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice),
      })),
      taxRate: Number(po.taxRate),
      taxIncluded: po.taxIncluded,
    });

    try {
      await unsafePrisma.purchaseOrder.update({
        where: { id: po.id, userId: user.id }, // 防 IDOR：unsafePrisma 不自動加 userId
        data: {
          status: 'CONFIRMED',
          subtotal: new Prisma.Decimal(recomputed.subtotal),
          taxAmount: new Prisma.Decimal(recomputed.taxAmount),
          total: new Prisma.Decimal(recomputed.total),
        },
      });
      results.push({ id, status: 'confirmed', total: recomputed.total });
    } catch (e) {
      results.push({ id, status: 'failed', error: (e as Error).message });
    }
  }

  return ok({
    total: results.length,
    confirmed: results.filter((r) => r.status === 'confirmed').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  });
});
