'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Decimal from 'decimal.js';
import { Card } from '@/components/ui/card';
import { SearchInput } from '@/components/ui/search-input';
import { Table, Thead, Tbody, Tr, Td } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { SortHeader, type SortState } from '@/components/ui/sortable-table';
import { PaymentModal } from '@/components/payment-modal';
import { PostPaymentModal } from '@/components/post-payment-modal';
import { useToast } from '@/components/ui/toast';
import { formatTWD, formatDate, t } from '@/lib/i18n/zh-TW';
import { cn } from '@/lib/utils';
import type { PaymentStatus } from '@/lib/payable';

export type PayableItem = {
  id: string;
  orderNumber: string | null;
  orderDate: string;
  dueDate: string;
  dueSoon: boolean;
  supplierName: string;
  total: string;
  paidAmount: string;
  remaining: string;
  status: PaymentStatus;
  paymentTermType?: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM' | null;
};

export type PayableSummary = {
  overdueAmount: string;
  overdueCount: number;
  dueSoonAmount: string;
  dueSoonCount: number;
  unpaidTotal: string;
  unpaidCount: number;
};

type FilterKey = 'dueSoon' | 'unpaid' | 'overdue' | 'partial' | 'paid' | 'all';
type SortKey = 'dueDate' | 'remaining' | 'supplierName' | 'total' | 'status';

const filterOptions: { key: FilterKey; label: string; tone?: 'danger' | 'warning' }[] = [
  { key: 'unpaid', label: '未付清' },
  { key: 'overdue', label: '已逾期', tone: 'danger' },
  { key: 'dueSoon', label: '7 天內到期' },
  { key: 'partial', label: '部分已付', tone: 'warning' },
  { key: 'paid', label: '已付清' },
  { key: 'all', label: '全部' },
];

const statusBadge: Record<PaymentStatus, { tone: 'danger' | 'warning' | 'success' | 'info' | 'neutral'; label: string }> = {
  PAID: { tone: 'success', label: '已付清' },
  PARTIAL: { tone: 'info', label: '部分已付' },
  PARTIAL_OVERDUE: { tone: 'danger', label: '部分逾期' },
  OVERDUE: { tone: 'danger', label: '已逾期' },
  UNPAID: { tone: 'neutral', label: '未付' },
  VOIDED: { tone: 'neutral', label: '已作廢' },
};

export function PayableDashboard({ items, summary }: { items: PayableItem[]; summary: PayableSummary }) {
  const router = useRouter();
  const toast = useToast();
  const [paymentTarget, setPaymentTarget] = useState<PayableItem | null>(null);
  const [postTargets, setPostTargets] = useState<PayableItem[] | null>(null);
  const [filter, setFilter] = useState<FilterKey>('unpaid');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'dueDate', dir: 'asc' });
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const fByStatus = (it: PayableItem) => {
      switch (filter) {
        case 'unpaid':
          return it.status !== 'PAID';
        case 'overdue':
          return it.status === 'OVERDUE' || it.status === 'PARTIAL_OVERDUE';
        case 'dueSoon':
          return it.dueSoon;
        case 'partial':
          return it.status === 'PARTIAL' || it.status === 'PARTIAL_OVERDUE';
        case 'paid':
          return it.status === 'PAID';
        case 'all':
        default:
          return true;
      }
    };
    const q = query.trim().toLowerCase();
    const fByQuery = (it: PayableItem) => {
      if (!q) return true;
      return (
        it.supplierName.toLowerCase().includes(q) ||
        (it.orderNumber ?? '').toLowerCase().includes(q)
      );
    };
    const arr = items.filter((it) => fByStatus(it) && fByQuery(it));
    if (sort.key) {
      arr.sort((a, b) => {
        const cmp = compareItems(a, b, sort.key as SortKey);
        return sort.dir === 'desc' ? -cmp : cmp;
      });
    }
    return arr;
  }, [items, filter, query, sort]);

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = { unpaid: 0, dueSoon: 0, overdue: 0, partial: 0, paid: 0, all: items.length };
    for (const it of items) {
      if (it.dueSoon) c.dueSoon++;
      if (it.status !== 'PAID') c.unpaid++;
      if (it.status === 'OVERDUE' || it.status === 'PARTIAL_OVERDUE') c.overdue++;
      if (it.status === 'PARTIAL' || it.status === 'PARTIAL_OVERDUE') c.partial++;
      if (it.status === 'PAID') c.paid++;
    }
    return c;
  }, [items]);

  const selectedItems = useMemo(
    () => filtered.filter((it) => selected.has(it.id) && it.status !== 'PAID'),
    [filtered, selected],
  );
  const selectedTotal = selectedItems
    .reduce((acc, x) => acc.plus(new Decimal(x.remaining)), new Decimal(0))
    .toFixed(2);

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () => {
    const candidate = filtered.filter((it) => it.status !== 'PAID').map((it) => it.id);
    setSelected((prev) => {
      const next = new Set(prev);
      if (candidate.every((id) => next.has(id))) candidate.forEach((id) => next.delete(id));
      else candidate.forEach((id) => next.add(id));
      return next;
    });
  };

  const allOnPageSelected =
    filtered.filter((it) => it.status !== 'PAID').length > 0 &&
    filtered.filter((it) => it.status !== 'PAID').every((it) => selected.has(it.id));

  const handlePaymentSuccess = (message = '付款已登記') => {
    setPaymentTarget(null);
    setPostTargets(null);
    setSelected(new Set());
    toast.success(message);
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 單一連續細線應付指標列（點擊可快速篩選） */}
      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface shadow-sm sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <KpiCard
          tone="danger"
          label={t.payables.overdue}
          amount={summary.overdueAmount}
          count={summary.overdueCount}
          active={filter === 'overdue'}
          onClick={() => setFilter(filter === 'overdue' ? 'unpaid' : 'overdue')}
        />
        <KpiCard
          tone="warning"
          label={t.payables.dueSoon}
          amount={summary.dueSoonAmount}
          count={summary.dueSoonCount}
          active={filter === 'dueSoon'}
          onClick={() => setFilter(filter === 'dueSoon' ? 'unpaid' : 'dueSoon')}
        />
        <KpiCard
          tone="neutral"
          label={t.payables.totalUnpaid}
          amount={summary.unpaidTotal}
          count={summary.unpaidCount}
          active={filter === 'unpaid'}
          onClick={() => setFilter('unpaid')}
        />
      </div>

      <Card className="p-0">
        {/* 整合工具列：左側狀態切換 + 右側搜尋 */}
        <div className="flex flex-col gap-3 border-b border-border px-4 py-3 xl:flex-row xl:items-center xl:justify-between sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterOptions.map((opt) => (
              <FilterChip
                key={opt.key}
                active={filter === opt.key}
                count={counts[opt.key]}
                tone={opt.tone}
                onClick={() => setFilter(opt.key)}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
          <div className="flex min-h-11 w-full items-center gap-2 rounded-md border border-border-strong bg-bg px-2.5 xl:w-64">
            <Icon name="search" size="sm" className="shrink-0 text-text-3" />
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="搜尋供應商、單號…"
              className="h-10 min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-text outline-none placeholder:text-text-muted"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清除搜尋"
                className="flex h-10 w-10 items-center justify-center rounded text-text-3 hover:bg-surface-2 hover:text-text"
              >
                <Icon name="x" size="sm" />
              </button>
            )}
          </div>
        </div>

        {/* Batch action bar */}
        {selectedItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface-2 px-5 py-2.5">
            <Icon name="check" size="sm" className="text-text" />
            <div className="text-sm text-text">
              已選 <strong>{selectedItems.length}</strong> 筆，總額{' '}
              <strong className="mono num">{formatTWD(selectedTotal, true)}</strong>
            </div>
            <div className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              清除
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (selectedItems.length > 0) setPostTargets(selectedItems);
              }}
            >
              批次過帳 ({selectedItems.length})
            </Button>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-text-3">{t.payables.noData}</div>
        ) : (
          <>
            {/* 桌機版：表格 */}
            <div className="hidden xl:block">
              <Table>
                <Thead>
                  <Tr>
                    <th className="w-10 border-b border-border bg-surface-2 px-4 py-2.5 pl-5">
                      <input
                        type="checkbox"
                        aria-label="全選"
                        checked={allOnPageSelected}
                        onChange={toggleAll}
                      />
                    </th>
                    <SortHeader<SortKey>
                      label="到期日"
                      sortKey="dueDate"
                      sort={sort}
                      setSort={setSort}
                      className="w-[120px]"
                    />
                    <SortHeader<SortKey>
                      label="供應商"
                      sortKey="supplierName"
                      sort={sort}
                      setSort={setSort}
                      className="min-w-[112px]"
                    />
                    <th className="whitespace-nowrap border-b border-border bg-surface-2 px-4 py-2.5 text-left text-xs font-medium tracking-wide text-text-3">
                      進貨單
                    </th>
                    <SortHeader<SortKey> label="總額" sortKey="total" sort={sort} setSort={setSort} align="right" />
                    <SortHeader<SortKey> label="未付" sortKey="remaining" sort={sort} setSort={setSort} align="right" />
                    <SortHeader<SortKey> label="狀態" sortKey="status" sort={sort} setSort={setSort} />
                    <th className="w-[156px] border-b border-border bg-surface-2 px-4 py-2.5 text-right text-xs text-text-3">付款操作</th>
                  </Tr>
                </Thead>
                <Tbody>
                  {filtered.map((it) => {
                    const isOverdue = it.status === 'OVERDUE' || it.status === 'PARTIAL_OVERDUE';
                    const isPaid = it.status === 'PAID';
                    const badge = statusBadge[it.status];
                    return (
                      <Tr
                        key={it.id}
                        className={cn(isOverdue && 'bg-[color-mix(in_oklab,var(--danger)_4%,transparent)]')}
                      >
                        <Td className="pl-5">
                          <input
                            type="checkbox"
                            disabled={isPaid}
                            checked={selected.has(it.id)}
                            onChange={() => toggleOne(it.id)}
                            aria-label={`選取 ${it.id}`}
                          />
                        </Td>
                        <Td className="whitespace-nowrap font-semibold">
                          <div className="num">{formatDate(it.dueDate)}</div>
                        </Td>
                        <Td className="min-w-[112px] font-semibold">{it.supplierName}</Td>
                        <Td className="whitespace-nowrap">
                          <Link
                            href={`/purchase-orders/${it.id}`}
                            className="mono text-sm font-semibold text-brand-soft-text hover:underline"
                          >
                            {it.orderNumber ?? it.id.slice(0, 8)}
                          </Link>
                        </Td>
                        <Td className="num whitespace-nowrap text-right text-text-2">{formatTWD(it.total, true)}</Td>
                        <Td
                          className={cn(
                            'num whitespace-nowrap text-right text-base font-bold',
                            isOverdue ? 'text-danger' : 'text-text',
                          )}
                        >
                          {formatTWD(it.remaining, true)}
                        </Td>
                        <Td className="whitespace-nowrap">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </Td>
                        <Td className="whitespace-nowrap pr-5">
                          {!isPaid && (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" onClick={() => setPostTargets([it])}>
                                過帳
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setPaymentTarget(it)}>
                                部分付款
                              </Button>
                            </div>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </Tbody>
              </Table>
            </div>

            {/* 手機版：卡片列表（強調未付金額 + 到期日 + 一鍵過帳） */}
            <ul className="divide-y divide-border xl:hidden">
              {filtered.map((it) => {
                const isOverdue = it.status === 'OVERDUE' || it.status === 'PARTIAL_OVERDUE';
                const isPaid = it.status === 'PAID';
                const badge = statusBadge[it.status];
                return (
                  <li
                    key={it.id}
                    className={cn(
                      'px-4 py-3.5',
                      isOverdue && 'bg-[color-mix(in_oklab,var(--danger)_4%,transparent)]',
                    )}
                  >
                    <div className="mb-2 flex flex-wrap items-start gap-3">
                      {!isPaid && (
                        <input
                          type="checkbox"
                          checked={selected.has(it.id)}
                          onChange={() => toggleOne(it.id)}
                          aria-label={`選取 ${it.id}`}
                          className="mt-1 h-5 w-5 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-[1_1_10rem]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all text-base font-semibold text-text">
                            {it.supplierName}
                          </span>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </div>
                        <Link
                          href={`/purchase-orders/${it.id}`}
                          className="mono text-xs text-brand-soft-text hover:underline"
                        >
                          {it.orderNumber ?? it.id.slice(0, 8)}
                        </Link>
                      </div>
                      <div className="ml-auto text-right">
                        <div className="text-xs uppercase tracking-wider text-text-3">未付</div>
                        <div
                          className={cn(
                            'num text-lg font-bold',
                            isOverdue ? 'text-danger' : 'text-text',
                          )}
                        >
                          {formatTWD(it.remaining, true)}
                        </div>
                      </div>
                    </div>

                    <div className={cn('mb-2 flex items-center gap-3 text-xs text-text-3', !isPaid && 'pl-8')}>
                      <span>
                        到期 <span className="num text-text-2">{formatDate(it.dueDate)}</span>
                      </span>
                      <span>
                        總額 <span className="num text-text-2">{formatTWD(it.total, true)}</span>
                      </span>
                    </div>

                    {!isPaid && (
                      <div className="flex gap-2 pl-8">
                        <Button size="sm" onClick={() => setPostTargets([it])} className="flex-1">
                          過帳
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPaymentTarget(it)}
                          className="flex-1"
                        >
                          部分付款
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {paymentTarget && (
        <PaymentModal
          purchaseOrder={paymentTarget}
          onClose={() => setPaymentTarget(null)}
          onSuccess={() => handlePaymentSuccess(`已登記 ${paymentTarget.supplierName} 付款`)}
        />
      )}
      {postTargets && (
        <PostPaymentModal
          targets={postTargets.map((p) => ({
            id: p.id,
            supplierName: p.supplierName,
            remaining: p.remaining,
            paymentTermType: p.paymentTermType,
          }))}
          onClose={() => setPostTargets(null)}
          onSuccess={() =>
            handlePaymentSuccess(
              postTargets.length > 1
                ? `已完成 ${postTargets.length} 筆批次過帳`
                : `已完成 ${postTargets[0].supplierName} 過帳`,
            )
          }
        />
      )}
    </div>
  );
}

function compareItems(a: PayableItem, b: PayableItem, key: SortKey): number {
  switch (key) {
    case 'dueDate':
      return a.dueDate.localeCompare(b.dueDate);
    case 'remaining':
      return new Decimal(a.remaining).minus(b.remaining).toNumber();
    case 'total':
      return new Decimal(a.total).minus(b.total).toNumber();
    case 'supplierName':
      return a.supplierName.localeCompare(b.supplierName, 'zh-Hant');
    case 'status':
      return a.status.localeCompare(b.status);
  }
}

function KpiCard({
  tone,
  label,
  amount,
  count,
  active,
  onClick,
}: {
  tone: 'danger' | 'warning' | 'neutral';
  label: string;
  amount: string;
  count: number;
  active?: boolean;
  onClick?: () => void;
}) {
  const map = {
    danger: {
      text: count > 0 ? 'text-danger' : 'text-text',
      badge: 'border-danger-border bg-danger-soft text-danger',
    },
    warning: {
      text: count > 0 ? 'text-warning' : 'text-text',
      badge: 'border-warning-border bg-warning-soft text-warning',
    },
    neutral: {
      text: 'text-text',
      badge: 'border-border bg-surface-2 text-text-2',
    },
  } as const;
  const c = map[tone];
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'relative flex min-w-0 flex-wrap items-center justify-between gap-x-3 px-4 py-3 sm:block sm:px-5 sm:py-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--brand-ring)]',
        active ? 'bg-brand-soft' : 'bg-surface hover:bg-surface-2',
      )}
    >
      {active && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-brand" aria-hidden="true" />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-text-2">{label}</span>
        <span className={cn('mono num shrink-0 rounded border px-1.5 py-0.5 text-xs font-medium', c.badge)}>
          {count} 筆
        </span>
      </div>
      <div className={cn('num break-all text-lg font-bold tracking-tight sm:mt-2 sm:text-2xl', c.text)}>
        {formatTWD(amount, true)}
      </div>
    </button>
  );
}

interface FilterChipProps extends React.HTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  count: number;
  tone?: 'danger' | 'warning';
}

function FilterChip({ active, count, tone, children, className, ...rest }: FilterChipProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-sm font-medium transition-colors',
        active
          ? 'border-brand bg-brand text-brand-fg'
          : 'border-border bg-surface text-text-2 hover:border-border-strong hover:bg-surface-2 hover:text-text',
        tone === 'danger' && !active && count > 0 && 'text-danger',
        tone === 'warning' && !active && count > 0 && 'text-warning',
        className,
      )}
      aria-pressed={active}
      {...rest}
    >
      {children}
      <span className={cn('mono num text-xs', active ? 'text-brand-fg' : 'text-text-3')}>{count}</span>
    </button>
  );
}
