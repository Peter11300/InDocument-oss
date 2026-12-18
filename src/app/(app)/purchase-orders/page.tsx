import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { createScopedPrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { PurchaseOrdersView, type PurchaseOrderRow } from '@/components/purchase-orders-view';
import { calculatePaymentStatus } from '@/lib/payable';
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
  const orders = await db.purchaseOrder.findMany({
    where: { voidedAt: null, discardedAt: null },
    include: {
      supplier: { select: { name: true } },
      _count: { select: { items: true } },
    },
    orderBy: { orderDate: 'desc' },
    take: 200,
  });

  const today = new Date();
  const rows: PurchaseOrderRow[] = orders.map((po) => ({
    id: po.id,
    orderNumber: po.orderNumber,
    orderDate: po.orderDate.toISOString(),
    dueDate: po.dueDate.toISOString(),
    supplierName: po.supplier.name,
    itemCount: po._count.items,
    total: po.total.toString(),
    paidAmount: po.paidAmount.toString(),
    status: po.status as 'DRAFT' | 'PENDING_REVIEW' | 'CONFIRMED' | 'VOIDED',
    paymentStatus: calculatePaymentStatus({
      voidedAt: po.voidedAt,
      paidAmount: po.paidAmount.toString(),
      total: po.total.toString(),
      dueDate: po.dueDate,
      today,
    }),
  }));

  const monthOrders = rows.filter((r) => {
    const d = new Date(r.orderDate);
    return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth();
  });

  return (
    <>
      <TopBar
        title={t.purchaseOrders.title}
        sub={`本月 ${monthOrders.length} 張`}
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
