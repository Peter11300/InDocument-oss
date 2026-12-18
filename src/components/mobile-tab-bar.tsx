'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { Icon, type IconName } from '@/components/ui/icon';
import { ReadingSettings } from './ui/reading-settings';
import { cn } from '@/lib/utils';

interface Tab {
  href: string;
  label: string;
  icon: IconName;
  badge?: number;
}

export function MobileTabBar({
  userName,
  draftCount = 0,
}: {
  userName?: string | null;
  draftCount?: number;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  const tabs: Tab[] = [
    { href: '/dashboard', label: '儀表板', icon: 'dashboard' },
    { href: '/payables', label: '應付', icon: 'wallet' },
    { href: '/inbox/drafts', label: '待確認', icon: 'receipt', badge: draftCount },
    { href: '/purchase-orders', label: '進貨單', icon: 'package' },
  ];

  const isMoreActive =
    pathname.startsWith('/suppliers') ||
    pathname.startsWith('/logs') ||
    pathname.startsWith('/settings');

  const initial = (userName?.trim()?.[0] ?? 'U').toUpperCase();

  return (
    <>
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 bg-[rgba(19,17,15,0.45)] backdrop-blur-sm md:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="更多功能"
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[95dvh] overflow-y-auto rounded-t-2xl border-t border-border bg-surface pb-[max(20px,env(safe-area-inset-bottom))] shadow-lg animate-in"
          >
            <div className="mx-auto my-2.5 h-1 w-10 rounded-full bg-border-strong" />

            <div className="flex items-center justify-between border-b border-border px-5 pb-3 pt-1">
              <div className="flex items-center gap-3 min-w-0">
                <div className="avatar h-9 w-9 shrink-0 text-sm">{initial}</div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text">
                    {userName ?? '已登入'}
                  </div>
                  <div className="text-xs text-text-3">更多功能與設定</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="關閉選單"
                className="flex h-11 w-11 items-center justify-center rounded-md text-text-3 hover:bg-surface-2 hover:text-text"
              >
                <Icon name="x" size="md" />
              </button>
            </div>

            <div className="space-y-1 p-3">
              {[
                { href: '/suppliers', label: '供應商管理', icon: 'building' as IconName },
                { href: '/logs', label: '操作紀錄', icon: 'history' as IconName },
                { href: '/settings/drive', label: 'Google Drive 自動建單設定', icon: 'settings' as IconName },
              ].map((item) => {
                const active = pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      'flex items-center gap-3 rounded-md px-3.5 py-2.5 text-sm font-medium transition-colors',
                      active
                        ? 'bg-surface-2 rounded-md bg-brand-soft font-bold text-brand-soft-text'
                        : 'text-text-2 hover:bg-surface-2 hover:text-text',
                    )}
                  >
                    <Icon name={item.icon} size="md" />
                    <span className="flex-1">{item.label}</span>
                    <Icon name="chevronRight" size="md" className="text-text-3" />
                  </Link>
                );
              })}
            </div>

            <div className="mx-4 space-y-3 border-t border-border pt-3.5">
              <ReadingSettings />

              <button
                type="button"
                onClick={() => signOut({ callbackUrl: '/login' })}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-danger-soft"
              >
                <Icon name="logout" size="md" />
                登出帳號
              </button>
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="行動裝置主選單"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-surface pb-[max(8px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-sm md:hidden"
      >
        {tabs.map((tab) => {
          const active = pathname.startsWith(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex flex-1 flex-col items-center gap-0.5 px-0 py-1 text-xs transition-colors',
                active ? 'rounded-md bg-brand-soft font-bold text-brand-soft-text' : 'font-medium text-text-3 hover:text-text-2',
              )}
            >
              <span className="relative inline-flex">
                <Icon name={tab.icon} size="md" />
                {tab.badge && tab.badge > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-danger px-1 py-0.5 text-xs font-bold leading-none text-brand-fg">
                    {tab.badge > 99 ? '99+' : tab.badge}
                  </span>
                ) : null}
              </span>
              <span>{tab.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          className={cn(
            'flex flex-1 flex-col items-center gap-0.5 px-0 py-1 text-xs transition-colors',
            isMoreActive || moreOpen ? 'rounded-md bg-brand-soft font-bold text-brand-soft-text' : 'font-medium text-text-3 hover:text-text-2',
          )}
          aria-expanded={moreOpen}
          aria-label="更多功能"
        >
          <Icon name="more" size="md" />
          <span>更多</span>
        </button>
      </nav>
    </>
  );
}
