import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { createScopedPrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { PurchaseOrdersView, type PurchaseOrderRow } from '@/components/purchase-orders-view';
import { calculatePaymentStatus } from '@/lib/payable';
import { itemCounts } from '@/lib/po/counts';
import { getTaiwanMonthDateIso } from '@/lib/taiwan-time';
import { t } from '@/lib/i18n/zh-TW';

export const dynamic = 'force-dynamic';

export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const sp = searchParams ? await searchParams : {};
  const initialTab =
    sp.tab === 'draft' || sp.tab === 'pending_review' || sp.tab === 'confirmed' || sp.tab === 'all'
      ? sp.tab
      : undefined;

  const db = createScopedPrisma(session.user.id);
  const now = new Date();
  const live = { voidedAt: null, discardedAt: null };
  const [orders, monthCount] = await Promise.all([
    db.purchaseOrder.findMany({
      where: live,
      include: { supplier: { select: { name: true } } },
      orderBy: { orderDate: 'desc' },
      take: 200,
    }),
    // 另外數：上面只取最近 200 張，本月超過 200 張時用它數會少算；月份以台灣時間為準
    db.purchaseOrder.count({
      where: {
        ...live,
        orderDate: { gte: new Date(getTaiwanMonthDateIso(now)), lt: new Date(getTaiwanMonthDateIso(now, 1)) },
      },
    }),
  ]);

  const counts = await itemCounts(orders.map((po) => po.id));
  const rows: PurchaseOrderRow[] = orders.map((po) => ({
    id: po.id,
    orderNumber: po.orderNumber,
    orderDate: po.orderDate.toISOString(),
    dueDate: po.dueDate.toISOString(),
    supplierName: po.supplier.name,
    itemCount: counts.get(po.id) ?? 0,
    total: po.total.toString(),
    paidAmount: po.paidAmount.toString(),
    status: po.status as 'DRAFT' | 'PENDING_REVIEW' | 'CONFIRMED' | 'VOIDED',
    paymentStatus: calculatePaymentStatus({
      voidedAt: po.voidedAt,
      paidAmount: po.paidAmount.toString(),
      total: po.total.toString(),
      dueDate: po.dueDate,
      today: now,
    }),
  }));

  return (
    <>
      <TopBar
        title={t.purchaseOrders.title}
        sub={`本月 ${monthCount} 張`}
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
        <PurchaseOrdersView rows={rows} initialTab={initialTab} />
      </div>
    </>
  );
}
