import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { Nav } from '@/components/nav';
import { AUTO_DRAFT_SOURCES } from '@/lib/po/draft-sources';
import { Providers } from '@/components/providers';
import { MobileTabBar } from '@/components/mobile-tab-bar';
import { TweaksPanel } from '@/components/tweaks-panel';
import { prisma } from '@/lib/prisma';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login');
  }

  // 計算「待確認」數量（OCR 直傳或 Drive 自動建立、等使用者確認），給 nav badge 用
  const draftCount = await prisma.purchaseOrder.count({
    where: {
      userId: session.user.id,
      status: 'PENDING_REVIEW',
      sourceType: { in: AUTO_DRAFT_SOURCES },
      discardedAt: null,
    },
  });

  return (
    <Providers>
      <div className="flex h-dvh bg-bg text-text">
        {/* 桌面側邊欄 — 行動版改用底部 tab bar */}
        <div className="hidden md:flex">
          <Nav
            userName={session.user.name ?? session.user.email}
            draftCount={draftCount}
          />
        </div>
        <main className="min-w-0 flex-1 overflow-auto pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      </div>
      <MobileTabBar
        userName={session.user.name ?? session.user.email}
        draftCount={draftCount}
      />
      <TweaksPanel />
    </Providers>
  );
}
