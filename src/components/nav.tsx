'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from '@/components/ui/icon';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  badge?: number;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

export function Nav({
  userName,
  draftCount = 0,
}: {
  userName?: string | null;
  draftCount?: number;
}) {
  const pathname = usePathname();
  const initial = (userName?.trim()?.[0] ?? 'U').toUpperCase();

  const groups: NavGroup[] = [
    {
      label: '帳務作業',
      items: [
        { href: '/dashboard', label: '儀表板', icon: 'dashboard' },
        { href: '/payables', label: '應付帳款', icon: 'wallet' },
        { href: '/inbox/drafts', label: '待確認', icon: 'receipt', badge: draftCount },
        { href: '/purchase-orders', label: '進貨單', icon: 'package' },
      ],
    },
    {
      label: '資料與稽核',
      items: [
        { href: '/suppliers', label: '供應商', icon: 'building' },
        { href: '/logs', label: '操作紀錄', icon: 'history' },
      ],
    },
    {
      label: '系統',
      items: [{ href: '/settings/drive', label: '設定', icon: 'settings' }],
    },
  ];

  return (
    <aside className="flex h-dvh w-[226px] shrink-0 flex-col border-r border-border bg-rail">
      <div className="flex h-[68px] shrink-0 items-center justify-between border-b border-border px-4">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-mark.svg?v=2" alt="" width="36" height="36" />
          <span className="truncate text-lg font-semibold tracking-[-0.02em] text-text">
            InDocument
          </span>
        </Link>
      </div>

      {/* Grouped navigation */}
      <nav aria-label="主導覽" className="flex-1 overflow-y-auto px-3 py-3">
        <div className="space-y-5">
          {groups.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 px-2.5 text-xs font-medium tracking-wider text-text-3">
                {group.label}
              </div>
              <div className="flex flex-col gap-0.5">
                {group.items.map((it) => {
                  const active = pathname.startsWith(it.href);
                  return (
                    <Link
                      key={it.href}
                      href={it.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 min-h-12 py-2 text-base transition-colors',
                        active
                          ? 'bg-white font-bold text-[#123f6c]'
                          : 'font-medium text-text-2 hover:bg-white/10 hover:text-text',
                      )}
                    >
                      <Icon
                        name={it.icon}
                        size="lg"
                        className={active ? 'text-current' : 'text-text-3'}
                      />
                      <span className="flex-1 truncate">{it.label}</span>
                      {it.badge && it.badge > 0 ? (
                        <span className="num ml-auto inline-flex min-w-[20px] items-center justify-center rounded border border-danger-border bg-danger-soft px-1.5 py-0.5 text-xs font-semibold leading-none text-danger">
                          {it.badge > 99 ? '99+' : it.badge}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </nav>

      {/* Account footer */}
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2.5 rounded-md px-1.5 py-1">
          <div className="avatar shrink-0 bg-white/10">{initial}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium leading-tight text-text">
              {userName ?? '已登入'}
            </div>
            <div className="mono truncate text-xs text-text-3">工作區帳號</div>
          </div>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: '/login' })}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-3 transition-colors hover:bg-white/10 hover:text-text"
            title="登出"
            aria-label="登出"
          >
            <Icon name="logout" size="md" />
          </button>
        </div>
      </div>
    </aside>
  );
}
