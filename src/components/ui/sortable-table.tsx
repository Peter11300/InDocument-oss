'use client';

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface SortState<K extends string = string> {
  key: K | null;
  dir: 'asc' | 'desc' | null;
}

interface SortHeaderProps<K extends string> {
  label: ReactNode;
  sortKey: K;
  sort: SortState<K>;
  setSort: (next: SortState<K>) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
  style?: CSSProperties;
}

export function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  setSort,
  align = 'left',
  className,
  style,
}: SortHeaderProps<K>) {
  const active = sort.key === sortKey;
  const dir = active ? sort.dir : null;
  const cycle = () => {
    if (!active) setSort({ key: sortKey, dir: 'asc' });
    else if (dir === 'asc') setSort({ key: sortKey, dir: 'desc' });
    else setSort({ key: null, dir: null });
  };
  return (
    <th
      aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
      className={cn(
        'cursor-pointer select-none whitespace-nowrap border-b border-border bg-surface-2 px-4 py-0 text-xs font-medium tracking-wide transition-colors hover:text-text',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        align === 'left' && 'text-left',
        active ? 'text-text' : 'text-text-3',
        className,
      )}
      style={style}
      scope="col"
    >
      <button type="button" onClick={cycle} className={cn('inline-flex min-h-12 items-center gap-1', align === 'right' && 'flex-row-reverse')}>
        {label}
        <span aria-hidden="true" className="inline-flex flex-col leading-none text-[10px] text-text-3">
          <span className={cn(dir === 'asc' ? 'opacity-100 text-text' : 'opacity-35')}>▲</span>
          <span className={cn(dir === 'desc' ? 'opacity-100 text-text' : 'opacity-35')}>▼</span>
        </span>
      </button>
    </th>
  );
}

export function useSortFilter<T, K extends string>(
  rows: readonly T[],
  initialSort: SortState<K>,
  searchKeys: readonly (keyof T)[],
) {
  const [sort, setSort] = useState<SortState<K>>(initialSort);
  const [query, setQuery] = useState('');

  const sorted = useMemo(() => {
    let next: T[] = [...rows];
    const q = query.trim().toLowerCase();
    if (q) {
      next = next.filter((row) =>
        searchKeys.some((k) => {
          const v = row[k];
          return v != null && String(v).toLowerCase().includes(q);
        }),
      );
    }
    if (sort.key) {
      const key = sort.key as unknown as keyof T;
      next.sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        let cmp = 0;
        if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
        else cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'zh-Hant');
        return sort.dir === 'desc' ? -cmp : cmp;
      });
    }
    return next;
  }, [rows, sort, query, searchKeys]);

  return { rows: sorted, sort, setSort, query, setQuery };
}
