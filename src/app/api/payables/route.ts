/**
 * GET /api/payables?view=due-list|monthly|by-supplier|aging
 *
 * SQL 未付優先版：在資料庫層即過濾 `paidAmount < total` 與 `discardedAt IS NULL`，
 * 避免歷史已付清單據超過 2000 筆時截斷未付項目或浪費伺服器記憶體。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { payablesQuerySchema } from '@/lib/schemas/payables';
import { calculatePaymentStatus, calculateAgingBucket } from '@/lib/payable';
import { getTaiwanDateIso } from '@/lib/taiwan-time';
import Decimal from 'decimal.js';

type OpenPoRow = {
  id: string;
  orderNumber: string | null;
  orderDate: Date;
  dueDate: Date;
  voidedAt: Date | null;
  supplierId: string;
  supplierName: string;
  total: string;
  paidAmount: string;
  paymentTermType: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM' | null;
};

type MonthlyBucketRow = { month: string; amount: string };
type SupplierBucketRow = { id: string; name: string; remaining: string; count: number };

export const GET = withAuth(async (req, { user }) => {
  const url = new URL(req.url);
  const { view } = payablesQuerySchema.parse(
    Object.fromEntries(url.searchParams.entries()),
  );

  const now = new Date();
  const twTodayIso = getTaiwanDateIso(now);
  const twTodayDate = new Date(`${twTodayIso}T12:00:00Z`);

  switch (view) {
    case 'due-list': {
      const orders = await unsafePrisma.$queryRaw<OpenPoRow[]>`
        SELECT
          po.id,
          po."orderNumber",
          po."orderDate",
          po."dueDate",
          po."voidedAt",
          s.id AS "supplierId",
          s.name AS "supplierName",
          po.total::text AS total,
          po."paidAmount"::text AS "paidAmount",
          po."paymentTermType"::text AS "paymentTermType"
        FROM "purchase_orders" po
        INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${user.id}
        WHERE po."userId" = ${user.id}
          AND po."voidedAt" IS NULL
          AND po."discardedAt" IS NULL
          AND po.status = 'CONFIRMED'
          AND po."paidAmount" < po.total
        ORDER BY po."dueDate" ASC
      `;

      const items = orders.map((po) => {
        const status = calculatePaymentStatus({
          voidedAt: po.voidedAt,
          paidAmount: po.paidAmount,
          total: po.total,
          dueDate: po.dueDate,
          today: twTodayDate,
        });
        const remaining = new Decimal(po.total).minus(po.paidAmount).toFixed(2);
        return {
          id: po.id,
          orderNumber: po.orderNumber,
          orderDate: po.orderDate,
          dueDate: po.dueDate,
          supplier: { id: po.supplierId, name: po.supplierName },
          total: new Decimal(po.total).toFixed(2),
          paidAmount: new Decimal(po.paidAmount).toFixed(2),
          remaining,
          status,
          paymentTermType: po.paymentTermType,
        };
      });

      const overdue = items.filter(
        (i) => i.status === 'OVERDUE' || i.status === 'PARTIAL_OVERDUE',
      );
      const dueSoon = items.filter((i) => {
        if (i.status !== 'UNPAID' && i.status !== 'PARTIAL') return false;
        const dueIso = i.dueDate.toISOString().slice(0, 10);
        const days = Math.round(
          (new Date(`${dueIso}T00:00:00Z`).getTime() -
            new Date(`${twTodayIso}T00:00:00Z`).getTime()) /
            (1000 * 60 * 60 * 24),
        );
        return days >= 0 && days <= 7;
      });
      const unpaid = items.filter((i) => i.status !== 'PAID');

      const sumRemaining = (arr: typeof items) =>
        arr.reduce((acc, x) => acc.plus(new Decimal(x.remaining)), new Decimal(0)).toFixed(2);

      return ok({
        items: unpaid,
        summary: {
          overdueAmount: sumRemaining(overdue),
          overdueCount: overdue.length,
          dueSoonAmount: sumRemaining(dueSoon),
          dueSoonCount: dueSoon.length,
          unpaidTotal: sumRemaining(unpaid),
          unpaidCount: unpaid.length,
        },
      });
    }

    case 'monthly': {
      const rows = await unsafePrisma.$queryRaw<MonthlyBucketRow[]>`
        SELECT
          to_char(po."dueDate", 'YYYY-MM') AS month,
          SUM(po.total - po."paidAmount")::text AS amount
        FROM "purchase_orders" po
        WHERE po."userId" = ${user.id}
          AND po."voidedAt" IS NULL
          AND po."discardedAt" IS NULL
          AND po.status = 'CONFIRMED'
          AND po."paidAmount" < po.total
        GROUP BY 1
        ORDER BY 1 ASC
      `;
      return ok({
        monthly: rows.map((r) => ({
          month: r.month,
          amount: new Decimal(r.amount).toFixed(2),
        })),
      });
    }

    case 'by-supplier': {
      const rows = await unsafePrisma.$queryRaw<SupplierBucketRow[]>`
        SELECT
          s.id,
          s.name,
          SUM(po.total - po."paidAmount")::text AS remaining,
          COUNT(*)::int AS count
        FROM "purchase_orders" po
        INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${user.id}
        WHERE po."userId" = ${user.id}
          AND po."voidedAt" IS NULL
          AND po."discardedAt" IS NULL
          AND po.status = 'CONFIRMED'
          AND po."paidAmount" < po.total
        GROUP BY s.id, s.name
        ORDER BY SUM(po.total - po."paidAmount") DESC
      `;
      return ok({
        suppliers: rows.map((s) => ({
          id: s.id,
          name: s.name,
          remaining: new Decimal(s.remaining).toFixed(2),
          count: Number(s.count) || 0,
        })),
      });
    }

    case 'aging': {
      const rows = await unsafePrisma.$queryRaw<Array<{ dueDate: Date; remaining: string }>>`
        SELECT
          po."dueDate",
          (po.total - po."paidAmount")::text AS remaining
        FROM "purchase_orders" po
        WHERE po."userId" = ${user.id}
          AND po."voidedAt" IS NULL
          AND po."discardedAt" IS NULL
          AND po.status = 'CONFIRMED'
          AND po."paidAmount" < po.total
      `;
      const buckets: Record<string, { count: number; amount: Decimal }> = {
        NOT_DUE: { count: 0, amount: new Decimal(0) },
        OVERDUE_1_30: { count: 0, amount: new Decimal(0) },
        OVERDUE_31_60: { count: 0, amount: new Decimal(0) },
        OVERDUE_61_90: { count: 0, amount: new Decimal(0) },
        OVERDUE_91_180: { count: 0, amount: new Decimal(0) },
        OVERDUE_180_PLUS: { count: 0, amount: new Decimal(0) },
      };
      for (const po of rows) {
        const remaining = new Decimal(po.remaining);
        if (remaining.lte(0)) continue;
        const bucket = calculateAgingBucket(po.dueDate, twTodayDate);
        buckets[bucket].count++;
        buckets[bucket].amount = buckets[bucket].amount.plus(remaining);
      }
      return ok({
        aging: Object.entries(buckets).map(([bucket, v]) => ({
          bucket,
          count: v.count,
          amount: v.amount.toFixed(2),
        })),
      });
    }
  }
});
