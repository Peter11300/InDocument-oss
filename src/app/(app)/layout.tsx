import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { Nav } from '@/components/nav';
import { AUTO_DRAFT_SOURCES } from '@/lib/po/draft-sources';
import { Providers } from '@/components/providers';
import { MobileTabBar } from '@/components/mobile-tab-bar';
import { TweaksPanel } from '@/components/tweaks-panel';
import { env } from '@/lib/env';
import { unsafePrisma } from '@/lib/scoped-prisma';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login');
  }

  const [draftCount, drivePaused] = await Promise.all([
    // 計算「待確認」數量（OCR 直傳或 Drive 自動建立、等使用者確認），給 nav badge 用
    unsafePrisma.purchaseOrder.count({
      where: {
        userId: session.user.id,
        status: 'PENDING_REVIEW',
        sourceType: { in: AUTO_DRAFT_SOURCES },
        discardedAt: null,
      },
    }),
    // 整站關閉 Drive 同步時不提示：登入不會要 Drive 權限，重新連結也清不掉標記
    env.DRIVE_SYNC_ENABLED
      ? unsafePrisma.user.count({ where: { id: session.user.id, driveSyncEnabled: true, driveAuthInvalid: true } })
      : 0,
  ]);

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
        <main className="min-w-0 flex-1 overflow-auto pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">
          {drivePaused > 0 && (
            <Link
              href="/settings/drive"
              className="flex min-h-11 flex-wrap items-center gap-x-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-sm font-medium text-danger sm:px-6"
            >
              Google Drive 授權已失效，新照片不會自動建單。
              <span className="underline">重新連結</span>
            </Link>
          )}
          {children}
        </main>
      </div>
      <MobileTabBar
        userName={session.user.name ?? session.user.email}
        draftCount={draftCount}
      />
      <TweaksPanel />
    </Providers>
  );
}
