'use client';

import { useEffect, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { formatTWD } from '@/lib/i18n/zh-TW';
import { cn } from '@/lib/utils';
import Decimal from 'decimal.js';
import type { PoItemRow } from './types';

type Props = {
  items: PoItemRow[];
  onChange: (items: PoItemRow[]) => void;
  taxRate: string;
  taxIncluded: boolean;
  readOnly?: boolean;
};

const TWO_DP = 2;

const blank = (): PoItemRow => ({
  itemCode: '',
  itemName: '',
  unit: '式',
  quantity: '1',
  unitPrice: '',
});

export function PoItemsTable({ items, onChange, taxRate, taxIncluded, readOnly }: Props) {
  const update = (i: number, field: keyof PoItemRow, value: string) => {
    onChange(items.map((it, idx) => (idx === i ? { ...it, [field]: value } : it)));
  };
  const add = () => onChange([...items, blank()]);
  const remove = (i: number) => onChange(items.filter((_, idx) => idx !== i));

  const itemNameRefs = useRef<(HTMLInputElement | null)[]>([]);
  const focusNewItemNameRef = useRef<number | null>(null);

  useEffect(() => {
    if (focusNewItemNameRef.current !== null) {
      const idx = focusNewItemNameRef.current;
      const el = itemNameRefs.current[idx];
      el?.focus();
      focusNewItemNameRef.current = null;
    }
  }, [items.length]);

  const handleUnitPriceKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
  ) => {
    if (e.key !== 'Tab' || e.shiftKey) return;
    const isLastRow = rowIdx === items.length - 1;
    const currentRow = items[rowIdx];
    if (isLastRow && (currentRow.itemName.trim() || currentRow.unitPrice.trim())) {
      e.preventDefault();
      add();
      focusNewItemNameRef.current = rowIdx + 1;
    }
  };

  const lineAmount = (it: PoItemRow): Decimal =>
    new Decimal(it.quantity || '0')
      .times(it.unitPrice || '0')
      .toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);

  const validItems = items.filter(
    (it) => it.itemName.trim() && parseFloat(it.unitPrice || '0') > 0,
  );
  const grossSum = validItems.reduce((acc, it) => acc.plus(lineAmount(it)), new Decimal(0));
  const taxRateD = new Decimal(taxRate);
  let subtotal: Decimal;
  let taxAmount: Decimal;
  if (taxIncluded) {
    subtotal = grossSum
      .dividedBy(new Decimal(1).plus(taxRateD))
      .toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);
    taxAmount = grossSum.minus(subtotal);
  } else {
    subtotal = grossSum;
    taxAmount = grossSum.times(taxRateD).toDecimalPlaces(TWO_DP, Decimal.ROUND_HALF_UP);
  }
  const total = subtotal.plus(taxAmount);

  return (
    <Card>
      <CardContent className="p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-2 justify-between">
          <h3 className="text-base font-semibold text-text">進貨明細</h3>
          {!readOnly && (
            <p className="text-xs text-text-3">
              <kbd>Tab</kbd> 自動跳格 · 最後一格 <kbd>Tab</kbd> 自動新增列
            </p>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="block w-full text-sm xl:table">
            <thead className="hidden xl:table-header-group text-xs font-medium text-text-3">
              <tr>
                <th className="w-8 py-2 text-left">#</th>
                <th className="px-2 py-2 text-left">品號</th>
                <th className="px-2 py-2 text-left">品名 / 規格</th>
                <th className="w-24 px-2 py-2 text-right">數量</th>
                <th className="w-20 px-2 py-2 text-left">單位</th>
                <th className="w-28 px-2 py-2 text-right">單價</th>
                <th className="w-32 px-2 py-2 text-right">金額</th>
                {!readOnly && <th className="w-8" />}
              </tr>
            </thead>
            <tbody className="block xl:table-row-group">
              {items.map((it, i) => {
                const amt = lineAmount(it);
                const hasContent = it.itemName.trim() || it.itemCode.trim();
                return (
                  <tr key={i} className="grid grid-cols-2 items-end gap-x-2 border-t border-border py-3 xl:table-row">
                    <td className="col-span-2 py-2 font-semibold text-text-2"><span className="xl:hidden">明細 </span>{i + 1}</td>
                    <td className="col-span-2 px-1 py-2">
                      <span className="mb-1 block text-text-2 xl:hidden">品號</span>
                      <Input
                        aria-label={`第 ${i + 1} 列品號`}
                        className="text-sm"
                        placeholder="品號（選填）"
                        value={it.itemCode}
                        onChange={(e) => update(i, 'itemCode', e.target.value)}
                        disabled={readOnly}
                      />
                    </td>
                    <td className="col-span-2 px-1 py-2">
                      <span className="mb-1 block text-text-2 xl:hidden">品名 / 規格</span>
                      <Input
                        aria-label={`第 ${i + 1} 列品名 / 規格`}
                        className="text-sm"
                        placeholder="品名"
                        value={it.itemName}
                        onChange={(e) => update(i, 'itemName', e.target.value)}
                        disabled={readOnly}
                        ref={(el) => {
                          itemNameRefs.current[i] = el;
                        }}
                      />
                    </td>
                    <td className="px-1 py-2">
                      <span className="mb-1 block text-text-2 xl:hidden">數量</span>
                      <Input
                        aria-label={`第 ${i + 1} 列數量`}
                        className="num text-right text-sm"
                        inputMode="decimal"
                        value={it.quantity}
                        onChange={(e) => update(i, 'quantity', e.target.value)}
                        disabled={readOnly}
                      />
                    </td>
                    <td className="px-1 py-2">
                      <span className="mb-1 block text-text-2 xl:hidden">單位</span>
                      <Input
                        aria-label={`第 ${i + 1} 列單位`}
                        className="text-sm"
                        value={it.unit}
                        onChange={(e) => update(i, 'unit', e.target.value)}
                        disabled={readOnly}
                      />
                    </td>
                    <td className="px-1 py-2">
                      <span className="mb-1 block text-text-2 xl:hidden">單價</span>
                      <Input
                        aria-label={`第 ${i + 1} 列單價`}
                        className="num text-right text-sm"
                        inputMode="decimal"
                        value={it.unitPrice}
                        onChange={(e) => update(i, 'unitPrice', e.target.value)}
                        onKeyDown={(e) => handleUnitPriceKeyDown(e, i)}
                        disabled={readOnly}
                      />
                    </td>
                    <td
                      className={cn(
                        'num break-all px-2 py-2 text-right',
                        hasContent ? 'font-semibold text-text' : 'text-text-muted',
                      )}
                    >
                      <span className="block text-text-2 xl:hidden">金額</span>
                      {hasContent ? formatTWD(amt.toFixed(2), false) : '—'}
                    </td>
                    {!readOnly && (
                      <td className="col-span-2 text-right xl:text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => remove(i)}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center text-danger"
                            aria-label={`刪除第 ${i + 1} 列`}
                          >
                            <Icon name="x" size="md" /><span className="xl:hidden">刪除此列</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!readOnly && (
          <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={add}>
            <Icon name="plus" size="sm" />
            新增一列
          </Button>
        )}

        <div className="mt-5 flex justify-end">
          <div className="w-64 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-text-2">未稅小計</span>
              <span className="num text-text">{formatTWD(subtotal.toFixed(2), false)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-2">營業稅 {Number(taxRate) * 100}%</span>
              <span className="num text-text">{formatTWD(taxAmount.toFixed(2), false)}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-2 text-base font-bold">
              <span className="text-text">含稅總計</span>
              <span className="num text-brand-soft-text">{formatTWD(total.toFixed(2), false)}</span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
