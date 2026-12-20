import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { createScopedPrisma } from '@/lib/scoped-prisma';
import { orderCountsBySupplier } from '@/lib/po/counts';
import { TopBar } from '@/components/ui/topbar';
import { SuppliersView } from '@/components/suppliers-view';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const db = createScopedPrisma(session.user.id);
  const [suppliers, orderCounts] = await Promise.all([
    db.supplier.findMany({ orderBy: { name: 'asc' } }),
    orderCountsBySupplier(session.user.id),
  ]);

  return (
    <>
      <TopBar title="供應商管理" sub={`共 ${suppliers.length} 家`} />
      <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 sm:py-6">
        <SuppliersView
          initial={suppliers.map((s) => ({
            id: s.id,
            name: s.name,
            contactName: s.contactName,
            phone: s.phone,
            taxId: s.taxId,
            paymentTermType: s.paymentTermType,
            paymentTermDays: s.paymentTermDays,
            notes: s.notes,
            orderCount: orderCounts.get(s.id) ?? 0,
            // v1.4
            address: s.address,
            email: s.email,
            mobile: s.mobile,
            lineId: s.lineId,
            category: s.category,
            bankName: s.bankName,
            bankAccountNumber: s.bankAccountNumber,
            bankAccountName: s.bankAccountName,
          }))}
        />
      </div>
    </>
  );
}
