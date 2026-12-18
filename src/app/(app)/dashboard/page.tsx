import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { TopBar } from '@/components/ui/topbar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { DashboardView } from '@/components/dashboard-view';
import { getTaiwanDateParts } from '@/lib/taiwan-time';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const tw = getTaiwanDateParts();
  const monthLabel = `${tw.year} 年 ${tw.month} 月`;

  return (
    <>
      <TopBar
        title="儀表板"
        sub={monthLabel}
        action={
          <Link href="/purchase-orders/new">
            <Button size="sm">
              <Icon name="plus" size="sm" />
              新增進貨單
            </Button>
          </Link>
        }
      />
      <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 sm:py-6">
        <DashboardView />
      </div>
    </>
  );
}
