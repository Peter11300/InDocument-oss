/**
 * 新增進貨單頁。Server Component 載入 supplier 列表，Client Component 處理表單互動。
 */

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { createScopedPrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { NewPurchaseOrderForm } from '@/components/new-purchase-order-form';
import { t } from '@/lib/i18n/zh-TW';

export const dynamic = 'force-dynamic';

export default async function NewPurchaseOrderPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const db = createScopedPrisma(session.user.id);
  const rawSuppliers = await db.supplier.findMany({
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      taxId: true,
      paymentTermType: true,
      paymentTermDays: true,
      purchaseOrders: {
        select: { orderDate: true },
        orderBy: { orderDate: 'desc' },
        take: 1,
      },
    },
  });
  const suppliers = rawSuppliers.map((s) => ({
    id: s.id,
    name: s.name,
    taxId: s.taxId,
    paymentTermType: s.paymentTermType,
    paymentTermDays: s.paymentTermDays,
    lastUsedAt: s.purchaseOrders[0]?.orderDate.toISOString().slice(0, 10) ?? null,
  }));

  return (
    <>
      <TopBar
        title={t.purchaseOrders.new}
        sub="自動暫存：重新整理也不會掉資料"
        action={
          <Link href="/purchase-orders">
            <Button variant="ghost" size="sm">
              <Icon name="chevronLeft" size="sm" />
              返回列表
            </Button>
          </Link>
        }
      />
      <div className="px-4 py-5 sm:px-8 sm:py-7">
        <div className="mx-auto max-w-5xl">
          <NewPurchaseOrderForm suppliers={suppliers} />
        </div>
      </div>
    </>
  );
}
