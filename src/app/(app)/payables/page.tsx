/**
 * 應付帳款看板（SQL 未付優先查詢版）。
 *
 * 效能與正確性設計：
 *   - 未結清單據（paidAmount < total）全部撈出，不再因歷史已付清單據超過 2000 筆而截斷真正未付帳款。
 *   - 已付清單據只取近期 100 筆供「已付清」頁籤檢視，避免累積數年歷史單據拖慢開頁。
 *   - 到期日與月份標籤統一採用台灣時間（Asia/Taipei）。
 */

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { calculatePaymentStatus } from '@/lib/payable';
import Decimal from 'decimal.js';
import { PayableDashboard } from '@/components/payable-dashboard';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { t } from '@/lib/i18n/zh-TW';
import { getTaiwanDateIso, getTaiwanDateParts } from '@/lib/taiwan-time';

export const dynamic = 'force-dynamic';

const RECENT_PAID_LIMIT = 100;

type PayableOrderRow = {
  id: string;
  orderNumber: string | null;
  orderDate: Date;
  dueDate: Date;
  voidedAt: Date | null;
  supplierName: string;
  total: string;
  paidAmount: string;
  paymentTermType: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM' | null;
};

export default async function PayablesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const userId = session.user.id;

  // 平行撈取：全部未結清 + 近期 100 筆已付清（嚴格帶 userId 隔離）
  const [unpaidRows, recentPaidRows] = await Promise.all([
    unsafePrisma.$queryRaw<PayableOrderRow[]>`
      SELECT
        po.id,
        po."orderNumber",
        po."orderDate",
        po."dueDate",
        po."voidedAt",
        s.name AS "supplierName",
        po.total::text AS total,
        po."paidAmount"::text AS "paidAmount",
        po."paymentTermType"::text AS "paymentTermType"
      FROM "purchase_orders" po
      INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${userId}
      WHERE po."userId" = ${userId}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."paidAmount" < po.total
      ORDER BY po."dueDate" ASC
    `,
    unsafePrisma.$queryRaw<PayableOrderRow[]>`
      SELECT
        po.id,
        po."orderNumber",
        po."orderDate",
        po."dueDate",
        po."voidedAt",
        s.name AS "supplierName",
        po.total::text AS total,
        po."paidAmount"::text AS "paidAmount",
        po."paymentTermType"::text AS "paymentTermType"
      FROM "purchase_orders" po
      INNER JOIN "suppliers" s ON s.id = po."supplierId" AND s."userId" = ${userId}
      WHERE po."userId" = ${userId}
        AND po."voidedAt" IS NULL
        AND po."discardedAt" IS NULL
        AND po.status = 'CONFIRMED'
        AND po."paidAmount" >= po.total
      ORDER BY po."dueDate" DESC
      LIMIT ${RECENT_PAID_LIMIT}
    `,
  ]);

  const now = new Date();
  const twTodayIso = getTaiwanDateIso(now);
  const twTodayDate = new Date(`${twTodayIso}T12:00:00Z`);
  const orders = [...unpaidRows, ...recentPaidRows];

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
      orderDate: po.orderDate.toISOString(),
      dueDate: po.dueDate.toISOString(),
      supplierName: po.supplierName,
      total: new Decimal(po.total).toFixed(2),
      paidAmount: new Decimal(po.paidAmount).toFixed(2),
      remaining,
      status,
      paymentTermType: po.paymentTermType,
    };
  });

  const sumRemaining = (filter: (i: (typeof items)[number]) => boolean) =>
    items
      .filter(filter)
      .reduce((acc, x) => acc.plus(new Decimal(x.remaining)), new Decimal(0))
      .toFixed(2);

  const overdue = items.filter(
    (i) => i.status === 'OVERDUE' || i.status === 'PARTIAL_OVERDUE',
  );
  const dueSoon = items.filter((i) => {
    if (i.status !== 'UNPAID' && i.status !== 'PARTIAL') return false;
    const dueIso = i.dueDate.slice(0, 10);
    const diffDays = Math.round(
      (new Date(`${dueIso}T00:00:00Z`).getTime() - new Date(`${twTodayIso}T00:00:00Z`).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    return diffDays >= 0 && diffDays <= 7;
  });

  const dueSoonIds = new Set(dueSoon.map(item => item.id));
  const summary = {
    overdueAmount: sumRemaining((i) => overdue.includes(i)),
    overdueCount: overdue.length,
    dueSoonAmount: sumRemaining((i) => dueSoonIds.has(i.id)),
    dueSoonCount: dueSoon.length,
    unpaidTotal: sumRemaining((i) => i.status !== 'PAID'),
    unpaidCount: items.filter((i) => i.status !== 'PAID').length,
  };

  const twParts = getTaiwanDateParts(now);
  const monthLabel = `${twParts.year} 年 ${twParts.month} 月`;

  return (
    <>
      <TopBar
        title={t.payables.title}
        sub={monthLabel}
        action={
          <Link href="/purchase-orders/new">
            <Button size="sm">
              <Icon name="plus" size="sm" />
              {t.purchaseOrders.new}
            </Button>
          </Link>
        }
      />
      <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 sm:py-6">
        <PayableDashboard items={items.map(item => ({ ...item, dueSoon: dueSoonIds.has(item.id) }))} summary={summary} />
      </div>
    </>
  );
}
