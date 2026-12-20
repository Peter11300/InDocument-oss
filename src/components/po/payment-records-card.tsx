'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import Decimal from 'decimal.js';
import { getTaiwanDateIso } from '@/lib/taiwan-time';
import type { PoPaymentRow } from './types';
import { numericInput } from '@/lib/calculations';

const blank = (): PoPaymentRow => ({
  id: crypto.randomUUID(),
  amount: '',
  paidAt: getTaiwanDateIso(),
  paymentMethod: '現金',
  notes: '',
  clientRequestId: crypto.randomUUID(),
});

export function PoPaymentRecordsCard({
  payments,
  onChange,
  total,
}: {
  payments: PoPaymentRow[];
  onChange: (payments: PoPaymentRow[]) => void;
  total: Decimal;
}) {
  const update = (id: string, field: keyof PoPaymentRow, value: string) => {
    onChange(payments.map((p) => (p.id === id ? { ...p, [field]: value } : p)));
  };
  const add = () => onChange([...payments, blank()]);
  const remove = (id: string) => onChange(payments.filter((p) => p.id !== id));

  const sum = payments.reduce(
    (acc, p) => acc.plus(new Decimal(numericInput(p.amount))),
    new Decimal(0),
  );
  const remaining = Decimal.max(total.minus(sum), 0);

  const status: '已付清' | '部分付款' | '未付款' =
    sum.gte(total) && total.gt(0) ? '已付清' : sum.gt(0) ? '部分付款' : '未付款';
  const statusTone: 'success' | 'warning' | 'neutral' =
    status === '已付清' ? 'success' : status === '部分付款' ? 'warning' : 'neutral';

  const fillFull = () => {
    if (remaining.lte(0)) return;
    onChange([...payments, { ...blank(), amount: remaining.toFixed(2) }]);
  };

  return (
    <Card>
      <CardContent className="p-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold text-text">付款記錄</h3>
          <Badge tone={statusTone}>{status}</Badge>
        </div>
        <p className="mb-4 text-xs text-text-3">可分多次記錄付款，系統自動計算剩餘應付金額</p>

        {payments.length === 0 ? (
          <button
            type="button"
            onClick={add}
            className="flex w-full items-center justify-center gap-2 rounded-md border-2 border-dashed border-border-strong py-3.5 text-sm text-text-3 transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-soft-text"
          >
            <Icon name="plus" size="sm" />
            新增付款記錄
          </button>
        ) : (
          <div className="space-y-2">
            {payments.map((p, idx) => (
              <div
                key={p.id}
                className="grid grid-cols-12 items-center gap-2 rounded-md border border-border bg-surface-2 p-2"
              >
                <div className="col-span-1 text-xs text-text-3">#{idx + 1}</div>
                <Input
                  className="col-span-3 h-9 text-sm"
                  type="date"
                  value={p.paidAt}
                  onChange={(e) => update(p.id, 'paidAt', e.target.value)}
                />
                <Input
                  className="col-span-2 h-9 text-sm"
                  placeholder="方式"
                  value={p.paymentMethod}
                  onChange={(e) => update(p.id, 'paymentMethod', e.target.value)}
                />
                <Input
                  className="num col-span-2 h-9 text-right text-sm"
                  inputMode="decimal"
                  placeholder="金額"
                  value={p.amount}
                  onChange={(e) => update(p.id, 'amount', e.target.value)}
                />
                <Input
                  className="col-span-3 h-9 text-sm"
                  placeholder="備註"
                  value={p.notes}
                  onChange={(e) => update(p.id, 'notes', e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => remove(p.id)}
                  className="col-span-1 flex justify-center text-text-3 transition-colors hover:text-danger"
                  aria-label={`移除第 ${idx + 1} 筆`}
                >
                  <Icon name="x" size="sm" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={add}>
                  <Icon name="plus" size="sm" />
                  新增付款記錄
                </Button>
                {total.gt(sum) && (
                  <Button type="button" variant="ghost" size="sm" onClick={fillFull}>
                    補足全額
                  </Button>
                )}
              </div>
              <div className="text-sm text-text-2">
                已付 <span className="num font-semibold text-text">{sum.toFixed(0)}</span>
                <span className="mx-1 text-text-3">/</span>
                剩餘 <span className="num font-semibold text-danger">{remaining.toFixed(0)}</span>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
