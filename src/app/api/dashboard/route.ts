/**
 * 儀表板資料 API（SQL 聚合版）。
 *
 * 效能設計：
 *   全部統計（KPI / 近 6 月趨勢 / 本月供應商排行 / 品項均價走勢 / 即將到期 top 5）
 *   皆於 PostgreSQL 端以參數化 SQL 完成聚合，不再拉回 2000 筆完整 PO 到 Node 記憶體重算，
 *   大批人員同時載入儀表板或單店累積上萬筆歷史單據時延遲與記憶體維持 O(1)。
 *   時間邊界統一採用台灣時間（Asia/Taipei）。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { z } from 'zod';
import Decimal from 'decimal.js';
import {
  getTaiwanDateIso,
  getTaiwanDateIsoShifted,
  getTaiwanMonthDateIso,
} from '@/lib/taiwan-time';

const dashboardQuerySchema = z.object({
  traceItem: z.string().max(100).optional(),
});

type MonthlyRow = { month_key: string; total: string; order_count: number };
type ApSummaryRow = {
  ap_total: string;
  ap_open_count: number;
  due_soon_total: string;
  due_soon_count: number;
};
type SupplierRankRow = { id: string; name: string; total: string };
type UpcomingRow = {
  id: string;
  orderNumber: string | null;
  supplierName: string;
  remaining: string;
  dueDate: Date;
  daysLeft: number;
};
type TopItemRow = { itemName: string };
type PriceTrendRow = { month_key: string; avg_price: string };

export const GET = withAuth(async (req, { user }) => {
  const url = new URL(req.url);
  const { traceItem } = dashboardQuerySchema.parse(
    Object.fromEntries(url.searchParams.entries()),
  );

  const now = new Date();
  const todayIso = getTaiwanDateIso(now);
  const sevenDaysIso = getTaiwanDateIsoShifted(now, 7);
  const thisMonthStartIso = getTaiwanMonthDateIso(now, 0);
  const prevMonthStartIso = getTaiwanMonthDateIso(now, -1);
  const sixMonthsStartIso = getTaiwanMonthDateIso(now, -5);

  const thisMonthKey = thisMonthStartIso.slice(0, 7);
  const prevMonthKey = prevMonthStartIso.slice(0, 7);

  // 平行執行核心 SQL 聚合（全部嚴格帶入 userId 隔離）
  const [monthlyRows, apRows, supplierRows, upcomingRows] = await Promise.all([
    unsafePrisma.$queryRaw<MonthlyRow[]>`
      SELECT
        to_char(po."orderDate", 'YYYY-MM') AS month_key,
        COALESCE(SUM(po.total), 0)::text AS total,
        COUNT(*)::int AS order_count
      FROM "purchase_orders" po
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."orderDate" >= ${sixMonthsStartIso}::date
      GROUP BY 1
    `,
    unsafePrisma.$queryRaw<ApSummaryRow[]>`
      SELECT
        COALESCE(SUM(po.total - po."paidAmount"), 0)::text AS ap_total,
        COUNT(*)::int AS ap_open_count,
        COALESCE(
          SUM(
            CASE
              WHEN po."dueDate" >= ${todayIso}::date AND po."dueDate" <= ${sevenDaysIso}::date
              THEN po.total - po."paidAmount"
              ELSE 0
            END
          ),
          0
        )::text AS due_soon_total,
        COUNT(*) FILTER (
          WHERE po."dueDate" >= ${todayIso}::date AND po."dueDate" <= ${sevenDaysIso}::date
        )::int AS due_soon_count
      FROM "purchase_orders" po
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."paidAmount" < po.total
    `,
    unsafePrisma.$queryRaw<SupplierRankRow[]>`
      SELECT
        s.id,
        s.name,
        COALESCE(SUM(po.total), 0)::text AS total
      FROM "purchase_orders" po
      INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${user.id}
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."orderDate" >= ${thisMonthStartIso}::date
      GROUP BY s.id, s.name
      ORDER BY SUM(po.total) DESC
    `,
    unsafePrisma.$queryRaw<UpcomingRow[]>`
      SELECT
        po.id,
        po."orderNumber",
        s.name AS "supplierName",
        (po.total - po."paidAmount")::text AS remaining,
        po."dueDate",
        (po."dueDate" - ${todayIso}::date)::int AS "daysLeft"
      FROM "purchase_orders" po
      INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${user.id}
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."paidAmount" < po.total
        AND po."dueDate" >= ${todayIso}::date
      ORDER BY po."dueDate" ASC
      LIMIT 5
    `,
  ]);

  // ---- 近 6 個月趨勢 & 本月 KPI ----
  const monthlyLookup = new Map<string, { total: Decimal; count: number }>();
  for (const r of monthlyRows) {
    monthlyLookup.set(r.month_key, {
      total: new Decimal(r.total),
      count: Number(r.order_count) || 0,
    });
  }

  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    monthKeys.push(getTaiwanMonthDateIso(now, -i).slice(0, 7));
  }

  const monthly = monthKeys.map((key) => {
    const m = Number(key.split('-')[1]);
    const rec = monthlyLookup.get(key);
    return {
      key,
      label: `${m}月`,
      amount: (rec?.total ?? new Decimal(0)).toFixed(0),
    };
  });

  const thisMonthRec = monthlyLookup.get(thisMonthKey) ?? { total: new Decimal(0), count: 0 };
  const prevMonthRec = monthlyLookup.get(prevMonthKey) ?? { total: new Decimal(0), count: 0 };
  const monthOverMonthPct = prevMonthRec.total.gt(0)
    ? thisMonthRec.total
        .minus(prevMonthRec.total)
        .dividedBy(prevMonthRec.total)
        .times(100)
        .toFixed(1)
    : null;
  const avgOrderAmount =
    thisMonthRec.count > 0
      ? thisMonthRec.total.dividedBy(thisMonthRec.count).toFixed(0)
      : '0';

  const apSummary = apRows[0] ?? {
    ap_total: '0',
    ap_open_count: 0,
    due_soon_total: '0',
    due_soon_count: 0,
  };

  // ---- 本月供應商排行 ----
  const top3 = supplierRows.slice(0, 3);
  const restSum = supplierRows
    .slice(3)
    .reduce((acc, x) => acc.plus(new Decimal(x.total)), new Decimal(0));
  const supplierPie = [
    ...top3.map((s) => ({ name: s.name, value: Number(new Decimal(s.total).toFixed(0)) })),
    ...(restSum.gt(0) ? [{ name: '其他', value: Number(restSum.toFixed(0)) }] : []),
  ];

  // ---- 品項價格走勢 ----
  let trackedItem: string | null = traceItem ?? null;
  if (!trackedItem && thisMonthRec.count > 0) {
    const topItems = await unsafePrisma.$queryRaw<TopItemRow[]>`
      SELECT pi."itemName"
      FROM "purchase_items" pi
      INNER JOIN "purchase_orders" po ON po.id = pi."purchaseOrderId"
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."orderDate" >= ${thisMonthStartIso}::date
      GROUP BY pi."itemName"
      ORDER BY SUM(pi.amount) DESC
      LIMIT 1
    `;
    trackedItem = topItems[0]?.itemName ?? null;
  }

  let priceTrend: { label: string; price: number | null }[] = [];
  if (trackedItem) {
    const trendRows = await unsafePrisma.$queryRaw<PriceTrendRow[]>`
      SELECT
        to_char(po."orderDate", 'YYYY-MM') AS month_key,
        AVG(pi."unitPrice")::text AS avg_price
      FROM "purchase_items" pi
      INNER JOIN "purchase_orders" po ON po.id = pi."purchaseOrderId"
      WHERE po."userId" = ${user.id}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."orderDate" >= ${sixMonthsStartIso}::date
        AND pi."itemName" = ${trackedItem}
      GROUP BY 1
    `;
    const priceMap = new Map(
      trendRows.map((r) => [r.month_key, Number(new Decimal(r.avg_price).toFixed(2))]),
    );
    priceTrend = monthKeys.map((key) => ({
      label: `${Number(key.split('-')[1])}月`,
      price: priceMap.get(key) ?? null,
    }));
  }

  const upcoming = upcomingRows.map((x) => ({
    id: x.id,
    orderNumber: x.orderNumber,
    supplierName: x.supplierName,
    remaining: new Decimal(x.remaining).toFixed(2),
    dueDate: x.dueDate,
    daysLeft: Math.max(0, Number(x.daysLeft) || 0),
  }));

  return ok({
    kpi: {
      thisMonthTotal: thisMonthRec.total.toFixed(0),
      thisMonthCount: thisMonthRec.count,
      monthOverMonthPct,
      avgOrderAmount,
      apTotal: new Decimal(apSummary.ap_total).toFixed(0),
      apOpenCount: Number(apSummary.ap_open_count) || 0,
      dueSoonTotal: new Decimal(apSummary.due_soon_total).toFixed(0),
      dueSoonCount: Number(apSummary.due_soon_count) || 0,
    },
    monthly,
    supplierPie,
    priceTrend: { item: trackedItem, data: priceTrend },
    upcoming,
  });
});
