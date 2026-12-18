'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { SearchInput } from '@/components/ui/search-input';
import { Table, Thead, Tbody, Tr, Td } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { SortHeader, type SortState } from '@/components/ui/sortable-table';
import { formatTWD, formatDate } from '@/lib/i18n/zh-TW';
import type { PaymentStatus } from '@/lib/payable';
import { cn } from '@/lib/utils';

export type PurchaseOrderRow = {
  id: string;
  orderNumber: string | null;
  orderDate: string;
  dueDate: string;
  supplierName: string;
  itemCount: number;
  total: string;
  paidAmount: string;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'CONFIRMED' | 'VOIDED';
  paymentStatus: PaymentStatus;
};

type Tab = 'draft' | 'pending_review' | 'confirmed' | 'all';
type SortKey = 'orderNumber' | 'orderDate' | 'supplierName' | 'itemCount' | 'total' | 'paymentStatus';

const paymentBadge: Record<PaymentStatus, { tone: 'success' | 'info' | 'danger' | 'warning' | 'neutral'; label: string }> = {
  PAID: { tone: 'success', label: '已付清' },
  PARTIAL: { tone: 'info', label: '部分已付' },
  PARTIAL_OVERDUE: { tone: 'danger', label: '部分逾期' },
  OVERDUE: { tone: 'danger', label: '已逾期' },
  UNPAID: { tone: 'neutral', label: '未付' },
  VOIDED: { tone: 'neutral', label: '已作廢' },
};

export function PurchaseOrdersView({
  rows,
  initialTab = 'confirmed',
}: {
  rows: PurchaseOrderRow[];
  initialTab?: Tab;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'orderDate', dir: 'desc' });
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const draftCount = rows.filter((r) => r.status === 'DRAFT').length;
  const pendingReviewCount = rows.filter((r) => r.status === 'PENDING_REVIEW').length;
  const confirmedCount = rows.filter((r) => r.status === 'CONFIRMED').length;

  const filtered = useMemo(() => {
    const byTab = (r: PurchaseOrderRow) => {
      if (tab === 'all') return true;
      if (tab === 'draft') return r.status === 'DRAFT';
      if (tab === 'pending_review') return r.status === 'PENDING_REVIEW';
      return r.status === 'CONFIRMED';
    };
    const q = query.trim().toLowerCase();
    const byQuery = (r: PurchaseOrderRow) => {
      if (!q) return true;
      return (
        (r.orderNumber ?? '').toLowerCase().includes(q) ||
        r.supplierName.toLowerCase().includes(q)
      );
    };
    const arr = rows.filter((r) => byTab(r) && byQuery(r));
    if (sort.key) {
      arr.sort((a, b) => {
        const cmp = compareRows(a, b, sort.key as SortKey);
        return sort.dir === 'desc' ? -cmp : cmp;
      });
    }
    return arr;
  }, [rows, tab, query, sort]);

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-0">
        {/* 整合工具列：左側分頁 + 右側搜尋（⌘K） */}
        <div className="flex flex-col gap-3 border-b border-border px-4 xl:flex-row xl:items-center xl:justify-between sm:px-5">
          <div className="flex flex-wrap items-center gap-x-4 whitespace-nowrap">
            <TabBtn active={tab === 'draft'} onClick={() => setTab('draft')} count={draftCount}>
              草稿
            </TabBtn>
            <TabBtn active={tab === 'pending_review'} onClick={() => setTab('pending_review')} count={pendingReviewCount}>
              待確認
            </TabBtn>
            <TabBtn active={tab === 'confirmed'} onClick={() => setTab('confirmed')} count={confirmedCount}>
              正式進貨單
            </TabBtn>
            <TabBtn active={tab === 'all'} onClick={() => setTab('all')} count={rows.length}>
              全部
            </TabBtn>
          </div>

          <div className="mb-3 flex min-h-11 w-full items-center gap-2 rounded-md border border-border-strong bg-bg px-2.5 sm:mb-0 xl:w-64">
            <Icon name="search" size="sm" className="shrink-0 text-text-3" />
            <SearchInput
              ref={searchRef}
              value={query}
              onValueChange={setQuery}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery('');
                  searchRef.current?.blur();
                }
              }}
              placeholder="搜尋單號、供應商…"
              className="h-10 min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-text outline-none placeholder:text-text-muted"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清除搜尋"
                className="flex h-10 w-10 items-center justify-center rounded text-text-3 hover:bg-surface-2 hover:text-text"
              >
                <Icon name="x" size="sm" />
              </button>
            ) : (
              <kbd className="hidden sm:inline-block">⌘K</kbd>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-text-3">沒有符合條件的進貨單</div>
        ) : (
          <>
            {/* 桌機版：表格 */}
            <div className="hidden xl:block">
              <Table>
                <Thead>
                  <Tr>
                    <SortHeader<SortKey>
                      label="單號"
                      sortKey="orderNumber"
                      sort={sort}
                      setSort={setSort}
                      className="pl-5"
                    />
                    <SortHeader<SortKey> label="進貨日" sortKey="orderDate" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="供應商" sortKey="supplierName" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="品項數" sortKey="itemCount" sort={sort} setSort={setSort} align="right" />
                    <SortHeader<SortKey> label="金額" sortKey="total" sort={sort} setSort={setSort} align="right" />
                    <SortHeader<SortKey> label="狀態" sortKey="paymentStatus" sort={sort} setSort={setSort} />
                    <th className="w-32 border-b border-border bg-surface-2 px-4 py-2.5" />
                  </Tr>
                </Thead>
                <Tbody>
                  {filtered.map((r) => {
                    const isDraft = r.status === 'DRAFT';
                    const isPendingReview = r.status === 'PENDING_REVIEW';
                    const badge = paymentBadge[r.paymentStatus];
                    return (
                      <Tr
                        key={r.id}
                        className={cn(
                          isDraft && 'bg-[color-mix(in_oklab,var(--warning-soft)_30%,transparent)]',
                        )}
                      >
                        <Td className="whitespace-nowrap pl-5">
                          <Link
                            href={`/purchase-orders/${r.id}`}
                            className={cn(
                              'mono text-sm font-medium hover:underline',
                              isDraft ? 'italic text-text-2' : 'text-accent',
                            )}
                          >
                            {r.orderNumber ?? r.id.slice(0, 8)}
                          </Link>
                        </Td>
                        <Td className="num whitespace-nowrap text-text-2">{formatDate(r.orderDate)}</Td>
                        <Td className="min-w-[160px] font-semibold">{r.supplierName}</Td>
                        <Td className="num whitespace-nowrap text-right text-text-2">{r.itemCount}</Td>
                        <Td className="num whitespace-nowrap text-right font-bold">{formatTWD(r.total, true)}</Td>
                        <Td className="whitespace-nowrap">
                          {isDraft ? (
                            <Badge tone="warning">草稿</Badge>
                          ) : isPendingReview ? (
                            <Badge tone="info">待確認</Badge>
                          ) : (
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                          )}
                        </Td>
                        <Td className="whitespace-nowrap pr-3 text-right">
                          <Link
                            href={`/purchase-orders/${r.id}`}
                            className="inline-flex min-h-11 items-center justify-center gap-1 rounded-md px-3 text-sm font-medium text-text-2 hover:bg-surface-2 hover:text-text"
                          >
                            <Icon name="eye" size="sm" />
                            查看
                          </Link>
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </div>

            {/* 手機版：卡片列表 */}
            <ul className="divide-y divide-border xl:hidden">
              {filtered.map((r) => {
                const isDraft = r.status === 'DRAFT';
                const isPendingReview = r.status === 'PENDING_REVIEW';
                const badge = paymentBadge[r.paymentStatus];
                return (
                  <li key={r.id}>
                    <Link
                      href={`/purchase-orders/${r.id}`}
                      className={cn(
                        'block px-4 py-3.5 transition-colors hover:bg-surface-2 active:bg-surface-2',
                        isDraft && 'bg-[color-mix(in_oklab,var(--warning-soft)_30%,transparent)]',
                      )}
                    >
                      <div className="mb-1.5 flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                'mono text-sm font-semibold',
                                isDraft ? 'italic text-text-2' : 'text-brand-soft-text',
                              )}
                            >
                              {r.orderNumber ?? r.id.slice(0, 8)}
                            </span>
                            {isDraft ? (
                              <Badge tone="warning">草稿</Badge>
                            ) : isPendingReview ? (
                              <Badge tone="info">待確認</Badge>
                            ) : (
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-base font-semibold text-text">
                            {r.supplierName}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="num text-base font-bold text-text">
                            {formatTWD(r.total, true)}
                          </div>
                          <div className="text-xs text-text-3">{r.itemCount} 項</div>
                        </div>
                      </div>
                      <div className="text-xs text-text-3">
                        進貨日 <span className="num text-text-2">{formatDate(r.orderDate)}</span>
                      </div>
                    </Link>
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

function compareRows(a: PurchaseOrderRow, b: PurchaseOrderRow, key: SortKey): number {
  switch (key) {
    case 'orderNumber':
      return (a.orderNumber ?? '').localeCompare(b.orderNumber ?? '', 'zh-Hant');
    case 'orderDate':
      return a.orderDate.localeCompare(b.orderDate);
    case 'supplierName':
      return a.supplierName.localeCompare(b.supplierName, 'zh-Hant');
    case 'itemCount':
      return a.itemCount - b.itemCount;
    case 'total':
      return parseFloat(a.total) - parseFloat(b.total);
    case 'paymentStatus':
      return a.paymentStatus.localeCompare(b.paymentStatus);
  }
}

function TabBtn({
  active,
  onClick,
  count,
  children,
}: {
  active: boolean;
  onClick: () => void;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex shrink-0 items-center gap-1.5 border-b-2 py-3 text-sm whitespace-nowrap transition-colors',
        active
          ? 'border-brand font-semibold text-text'
          : 'border-transparent font-medium text-text-3 hover:text-text',
      )}
    >
      {children}
      <span
        className={cn(
          'mono num rounded px-1.5 py-0.5 text-xs font-medium',
          active ? 'bg-surface-2 text-text' : 'text-text-3',
        )}
      >
        {count}
      </span>
    </button>
  );
}
