'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import { formatPaymentTerm } from '@/lib/i18n/zh-TW';
import type { PoSupplierLite } from './types';

type Props = {
  value: string;
  onChange: (v: string) => void;
  suppliers: PoSupplierLite[];
  matchedSupplier: PoSupplierLite | null;
  willCreateNew: boolean;
  disabled?: boolean;
  recentLimit?: number;
};

/**
 * 廠商輸入框 + 候選清單。最近使用前 3 名置頂——老闆每天進貨的對象重複度高。
 */
export function SupplierCombobox({
  value,
  onChange,
  suppliers,
  matchedSupplier,
  willCreateNew,
  disabled,
  recentLimit = 3,
}: Props) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  const { recent, others, all } = useMemo(() => {
    const sortedByRecent = [...suppliers].sort((a, b) => {
      const at = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0;
      const bt = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0;
      return bt - at;
    });
    const recent = sortedByRecent.filter((s) => s.lastUsedAt).slice(0, recentLimit);
    const recentIds = new Set(recent.map((s) => s.id));
    const others = suppliers
      .filter((s) => !recentIds.has(s.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW'));
    const q = value.trim();
    const matchAll = [...recent, ...others];
    const filtered = q
      ? matchAll.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()))
      : matchAll;
    return { recent, others, all: filtered };
  }, [suppliers, value, recentLimit]);

  useEffect(() => {
    setHighlight(0);
  }, [value]);

  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, all.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter' && all[highlight]) {
      e.preventDefault();
      onChange(all[highlight].name);
      setOpen(false);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <Input
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKey}
        aria-label="供應商"
        placeholder="輸入供應商名稱（無則自動新增）"
        autoComplete="off"
        disabled={disabled}
      />
      {open && all.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          {recent.length > 0 && (
            <li role="presentation" className="px-3 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-text-3">
              最近使用
            </li>
          )}
          {all.map((s, idx) => {
            const isRecent = recent.some((r) => r.id === s.id);
            const isFirstNonRecent =
              !isRecent && idx > 0 && recent.some((r) => r.id === all[idx - 1].id);
            return (
              <Fragment key={s.id}>
                {isFirstNonRecent && others.length > 0 && (
                  <li role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-text-3">
                    全部
                  </li>
                )}
                <li
                  role="option"
                  aria-selected={highlight === idx}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(s.name);
                    setOpen(false);
                  }}
                  onMouseEnter={() => setHighlight(idx)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between px-3 py-2 text-sm',
                    highlight === idx
                      ? 'bg-brand-soft text-brand-soft-text'
                      : 'text-text hover:bg-surface-2',
                  )}
                >
                  <span className="font-medium">{s.name}</span>
                  <span className="text-xs text-text-3">
                    {formatPaymentTerm(s.paymentTermType, s.paymentTermDays)}
                  </span>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
      {matchedSupplier && (
        <p className="mt-1.5 text-xs text-text-3">
          {matchedSupplier.taxId && `統編 ${matchedSupplier.taxId} · `}
          廠商預設條件：
          {formatPaymentTerm(matchedSupplier.paymentTermType, matchedSupplier.paymentTermDays)}
        </p>
      )}
      {willCreateNew && (
        <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-brand-soft-text">
          <Icon name="plus" size="sm" />
          將自動新增「{value}」（預設現金交易）
        </p>
      )}
    </div>
  );
}
