import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { createScopedPrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { EditPurchaseOrderForm } from '@/components/edit-purchase-order-form';

export const dynamic = 'force-dynamic';

export default async function EditPurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const db = createScopedPrisma(session.user.id);
  const [po, suppliers] = await Promise.all([
    db.purchaseOrder.findFirst({
      where: { id },
      include: {
        supplier: true,
        items: true,
        attachments: {
          select: { id: true, fileName: true, mimeType: true, fileSize: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    }),
    db.supplier.findMany({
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
    }),
  ]);
  if (!po) notFound();
  if (po.voidedAt) {
    return (
      <>
        <TopBar title="編輯進貨單" />
        <div className="px-4 py-5 sm:px-8 sm:py-7">
          <div className="mx-auto max-w-3xl rounded-md border-l-4 border-l-warning bg-warning-soft px-4 py-4 text-sm text-warning">
            此進貨單已作廢，無法編輯。
          </div>
        </div>
      </>
    );
  }

  const suppliersWithRecent = suppliers.map((s) => ({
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
        title="編輯進貨單"
        sub={po.orderNumber ?? po.id.slice(0, 8)}
        action={
          <Link href={`/purchase-orders/${id}`}>
            <Button variant="ghost" size="sm">
              <Icon name="chevronLeft" size="sm" />
              返回明細
            </Button>
          </Link>
        }
      />
      <div className="px-4 py-5 sm:px-8 sm:py-7">
        {/* 有附件時擴寬 container 給左圖右表單對照（同 detail 頁布局） */}
        <div
          className={`mx-auto ${po.attachments.length > 0 ? 'max-w-[1600px]' : 'max-w-5xl'}`}
        >
          <EditPurchaseOrderForm
            suppliers={suppliersWithRecent}
            attachments={po.attachments}
            initial={{
              id: po.id,
              status: po.status,
              orderNumber: po.orderNumber,
              orderDate: po.orderDate.toISOString().slice(0, 10),
              dueDate: po.dueDate.toISOString().slice(0, 10),
              dueDateManual: po.dueDateManual,
              invoiceNumber: po.externalId,
              supplierName: po.supplier.name,
              notes: po.notes,
              taxRate: po.taxRate.toString(), // '0'／'0.05'，要與稅別選單的值一致
              taxIncluded: po.taxIncluded,
              paymentTermType: po.paymentTermType,
              paymentTermDays: po.paymentTermDays,
              items: po.items.map((it) => ({
                itemCode: it.itemCode ?? '',
                itemName: it.itemName,
                unit: it.unit || '式', // 舊的辨識草稿單位是空的，原樣送回會存不了
                quantity: it.quantity.toString(),
                unitPrice: it.unitPrice.toString(),
              })),
            }}
          />
        </div>
      </div>
    </>
  );
}
