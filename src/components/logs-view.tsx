'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { SearchInput } from '@/components/ui/search-input';
import { Table, Thead, Tbody, Tr, Td } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Icon, type IconName } from '@/components/ui/icon';
import { SortHeader, type SortState } from '@/components/ui/sortable-table';
import { renderAuditDiff } from '@/lib/po/audit-renderer';
import { cn } from '@/lib/utils';

const ENTITY_LABEL: Record<string, string> = {
  PurchaseOrder: '進貨單',
  Payment: '付款',
  Supplier: '供應商',
  User: '帳號',
};

export type AuditAction =
  | 'PAYMENT_CREATED'
  | 'PAYMENT_DELETED'
  | 'PURCHASE_ORDER_CREATED'
  | 'PURCHASE_ORDER_UPDATED'
  | 'PURCHASE_ORDER_VOIDED'
  | 'SUPPLIER_CREATED'
  | 'SUPPLIER_UPDATED'
  | 'SUPPLIER_DELETED'
  | 'USER_LOGIN';

export interface LogRow {
  id: string;
  createdAt: string;
  userId: string;
  userName: string;
  userInitial: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  diff: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
}

const ACTION_META: Record<
  AuditAction,
  { label: string; icon: IconName; tone: 'success' | 'info' | 'danger' | 'warning' | 'brand' | 'neutral' }
> = {
  PAYMENT_CREATED: { label: '登記付款', icon: 'wallet', tone: 'brand' },
  PAYMENT_DELETED: { label: '刪除付款', icon: 'trash', tone: 'danger' },
  PURCHASE_ORDER_CREATED: { label: '新增進貨單', icon: 'plus', tone: 'success' },
  PURCHASE_ORDER_UPDATED: { label: '修改進貨單', icon: 'edit', tone: 'info' },
  PURCHASE_ORDER_VOIDED: { label: '進貨單作廢', icon: 'trash', tone: 'danger' },
  SUPPLIER_CREATED: { label: '新增供應商', icon: 'plus', tone: 'success' },
  SUPPLIER_UPDATED: { label: '修改供應商', icon: 'edit', tone: 'info' },
  SUPPLIER_DELETED: { label: '刪除供應商', icon: 'trash', tone: 'danger' },
  USER_LOGIN: { label: '登入', icon: 'logout', tone: 'neutral' },
};

type SortKey = 'createdAt' | 'userName' | 'action' | 'entityType';
type ActionFilter = AuditAction | 'all';

export function LogsView({ rows }: { rows: LogRow[] }) {
  const [actionFilter, setActionFilter] = useState<ActionFilter>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'createdAt', dir: 'desc' });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const arr = rows.filter((r) => {
      if (actionFilter !== 'all' && r.action !== actionFilter) return false;
      if (!q) return true;
      const ip = (r.metadata?.ip as string | undefined) ?? '';
      return (
        r.userName.toLowerCase().includes(q) ||
        r.entityId.toLowerCase().includes(q) ||
        r.entityType.toLowerCase().includes(q) ||
        ip.toLowerCase().includes(q)
      );
    });
    if (sort.key) {
      arr.sort((a, b) => {
        const cmp = compareLogs(a, b, sort.key as SortKey);
        return sort.dir === 'desc' ? -cmp : cmp;
      });
    }
    return arr;
  }, [rows, actionFilter, query, sort]);

  const counts = useMemo(() => {
    const c: Partial<Record<AuditAction, number>> = {};
    for (const r of rows) c[r.action] = (c[r.action] ?? 0) + 1;
    return c;
  }, [rows]);

  const todayCount = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();
    return rows.filter((r) => {
      const dt = new Date(r.createdAt);
      return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d;
    }).length;
  }, [rows]);

  return (
    <div className="flex flex-col gap-5">
      {/* 統計列 */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MiniStat label="今日操作" value={`${todayCount} 筆`} />
        <MiniStat label="近 7 日總計" value={`${rows.length} 筆`} />
        <MiniStat
          label="付款相關"
          value={`${(counts.PAYMENT_CREATED ?? 0) + (counts.PAYMENT_DELETED ?? 0)} 筆`}
          tone="brand"
        />
        <MiniStat
          label="進貨單變更"
          value={`${(counts.PURCHASE_ORDER_CREATED ?? 0) + (counts.PURCHASE_ORDER_UPDATED ?? 0) + (counts.PURCHASE_ORDER_VOIDED ?? 0)} 筆`}
          tone="warn"
        />
      </div>

      {/* 搜尋 + 篩選 */}
      <Card className="p-0">
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <Icon name="search" className="text-text-3" />
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="搜尋使用者、目標 ID、類別、IP…"
            className="min-h-11 min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-text outline-none placeholder:text-text-muted"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          <span className="mr-1 text-xs font-medium text-text-3">動作</span>
          <Chip active={actionFilter === 'all'} onClick={() => setActionFilter('all')}>
            全部 <span className="font-medium">{rows.length}</span>
          </Chip>
          {(Object.keys(ACTION_META) as AuditAction[]).map((k) => (
            <Chip key={k} active={actionFilter === k} onClick={() => setActionFilter(k)}>
              {ACTION_META[k].label} <span className="font-medium">{counts[k] ?? 0}</span>
            </Chip>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-text-3">沒有符合條件的紀錄</div>
        ) : (
          <>
            {/* 桌機版：表格 */}
            <div className="hidden xl:block">
              <Table>
                <Thead>
                  <Tr>
                    <SortHeader<SortKey>
                      label="時間"
                      sortKey="createdAt"
                      sort={sort}
                      setSort={setSort}
                      className="w-[150px] pl-5"
                    />
                    <SortHeader<SortKey>
                      label="使用者"
                      sortKey="userName"
                      sort={sort}
                      setSort={setSort}
                      className="min-w-[140px]"
                    />
                    <SortHeader<SortKey> label="動作" sortKey="action" sort={sort} setSort={setSort} className="w-[130px]" />
                    <SortHeader<SortKey> label="類別" sortKey="entityType" sort={sort} setSort={setSort} className="w-[96px]" />
                    <th className="whitespace-nowrap border-b border-border bg-surface-2 px-4 py-3 text-left text-sm font-medium text-text-3">
                      目標 / 內容
                    </th>
                    <th className="w-[160px] whitespace-nowrap border-b border-border bg-surface-2 px-4 py-3 text-left text-sm font-medium text-text-3">
                      來源
                    </th>
                  </Tr>
                </Thead>
                <Tbody>
                  {filtered.map((l) => {
                    const meta = ACTION_META[l.action];
                    const dt = new Date(l.createdAt);
                    const date = `${dt.getFullYear()}/${pad(dt.getMonth() + 1)}/${pad(dt.getDate())}`;
                    const time = `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
                    const ip = (l.metadata?.ip as string | undefined) ?? '—';
                    const ua = (l.metadata?.userAgent as string | undefined) ?? '—';
                    const diffSummary = formatLogDiff(l.action, l.diff);
                    return (
                      <Tr key={l.id}>
                        <Td className="whitespace-nowrap pl-5">
                          <div className="num text-sm text-text-2">{date}</div>
                          <div className="num mono text-xs text-text-3">{time}</div>
                        </Td>
                        <Td className="whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="avatar h-7 w-7 shrink-0 text-xs">{l.userInitial}</div>
                            <span className="text-sm font-semibold">{l.userName}</span>
                          </div>
                        </Td>
                        <Td className="whitespace-nowrap">
                          <Badge tone={meta.tone} className="px-2 py-1 text-xs font-semibold">
                            <Icon name={meta.icon} size="sm" className="h-3 w-3" />
                            {meta.label}
                          </Badge>
                        </Td>
                        <Td className="whitespace-nowrap text-sm text-text-2">
                          {ENTITY_LABEL[l.entityType] ?? l.entityType}
                        </Td>
                        <Td className="max-w-[280px]">
                          {l.entityType === 'PurchaseOrder' ? (
                            <Link
                              href={`/purchase-orders/${l.entityId}`}
                              className="mono block truncate text-xs font-semibold text-brand-soft-text hover:underline"
                              title={l.entityId}
                            >
                              {l.entityId}
                            </Link>
                          ) : (
                            <div className="mono truncate text-xs font-medium text-text-2" title={l.entityId}>
                              {l.entityId}
                            </div>
                          )}
                          {diffSummary ? (
                            <div className="mt-0.5 line-clamp-2 text-xs text-text-3">{diffSummary}</div>
                          ) : null}
                        </Td>
                        <Td className="whitespace-nowrap">
                          <div className="text-xs text-text-2">{trimUserAgent(ua)}</div>
                          <div className="mono text-xs text-text-3">{ip}</div>
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </div>

            {/* 手機版：時間軸卡片 */}
            <ul className="divide-y divide-border xl:hidden">
              {filtered.map((l) => {
                const meta = ACTION_META[l.action];
                const dt = new Date(l.createdAt);
                const dateStr = `${dt.getFullYear()}/${pad(dt.getMonth() + 1)}/${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
                return (
                  <li key={l.id} className="px-4 py-3">
                    <div className="mb-1.5 flex items-start gap-2">
                      <Badge tone={meta.tone} className="shrink-0 px-2 py-1 text-xs font-semibold">
                        <Icon name={meta.icon} size="sm" className="h-3 w-3" />
                        {meta.label}
                      </Badge>
                      <span className="num min-w-0 flex-1 truncate text-xs text-text-3">{dateStr}</span>
                    </div>
                    <div className="mb-1 flex items-center gap-2 pl-1">
                      <div className="avatar h-6 w-6 shrink-0 text-xs">{l.userInitial}</div>
                      <span className="truncate text-sm text-text-2">{l.userName}</span>
                      <span className="text-xs text-text-3">·</span>
                      <span className="text-xs text-text-3">
                        {ENTITY_LABEL[l.entityType] ?? l.entityType}
                      </span>
                    </div>
                    <div className="mono truncate text-xs font-semibold text-brand-soft-text">{l.entityId}</div>
                    {l.diff ? (
                      <div className="mt-1 line-clamp-2 text-xs text-text-3">
                        {formatLogDiff(l.action, l.diff)}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}

function compareLogs(a: LogRow, b: LogRow, key: SortKey): number {
  switch (key) {
    case 'createdAt':
      return a.createdAt.localeCompare(b.createdAt);
    case 'userName':
      return a.userName.localeCompare(b.userName, 'zh-Hant');
    case 'action':
      return a.action.localeCompare(b.action);
    case 'entityType':
      return a.entityType.localeCompare(b.entityType);
  }
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function formatLogDiff(action: AuditAction, diff: Record<string, unknown> | null): string {
  if (!diff) return '';
  const items = renderAuditDiff(action, diff);
  if (items.length > 0) {
    return items
      .slice(0, 3)
      .map((c) => `${c.label}：${c.text}`)
      .join(' · ');
  }
  const keys = Object.keys(diff);
  if (keys.length === 0) return '';
  return keys.slice(0, 4).join(' · ');
}

function trimUserAgent(ua: string): string {
  if (ua === '—') return '—';
  if (ua.includes('Mobile')) return 'Mobile';
  if (ua.includes('Chrome')) return 'Chrome';
  if (ua.includes('Safari')) return 'Safari';
  if (ua.includes('Firefox')) return 'Firefox';
  return ua.slice(0, 32);
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-medium transition-colors',
        active
          ? 'border-transparent bg-brand-soft text-brand-soft-text font-semibold'
          : 'border-border bg-surface text-text-2 hover:border-text-3 hover:text-text',
      )}
    >
      {children}
    </button>
  );
}

function MiniStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'brand' | 'warn';
}) {
  return (
    <Card className="p-3 sm:p-5">
      <div className="text-sm font-medium text-text-2">{label}</div>
      <div
        className={cn(
          'num mt-1.5 text-2xl font-bold tracking-tight',
          tone === 'brand' && 'text-brand-soft-text',
          tone === 'warn' && 'text-warning',
        )}
      >
        {value}
      </div>
    </Card>
  );
}
