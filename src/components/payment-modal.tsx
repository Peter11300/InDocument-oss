'use client';

import { useMemo, useState, useRef } from 'react';
import Decimal from 'decimal.js';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon, type IconName } from '@/components/ui/icon';
import { formatTWD, t } from '@/lib/i18n/zh-TW';
import { inferPaymentMethod } from '@/lib/po/payment-methods';
import { cn } from '@/lib/utils';
import type { PayableItem } from './payable-dashboard';
import { getTaiwanDateIso } from '@/lib/taiwan-time';

interface MethodTile {
  value: string;
  label: string;
  icon: IconName;
}

const METHOD_TILES: MethodTile[] = [
  { value: '現金', label: '現金', icon: 'wallet' },
  { value: '銀行轉帳', label: '匯款', icon: 'building' },
  { value: '支票', label: '票據', icon: 'receipt' },
  { value: '月結支票', label: '月結支票', icon: 'calendar' },
  { value: 'LINE Pay', label: 'LINE Pay', icon: 'fileText' },
  { value: '其他', label: '其他', icon: 'more' },
];

export function PaymentModal({
  purchaseOrder,
  onClose,
  onSuccess,
}: {
  purchaseOrder: PayableItem;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [amount, setAmount] = useState(purchaseOrder.remaining);
  const request = useRef<{ content: string; id: string } | null>(null);
  const [paidAt, setPaidAt] = useState(() => getTaiwanDateIso());
  const [paymentMethod, setPaymentMethod] = useState(
    inferPaymentMethod(purchaseOrder.paymentTermType ?? null),
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remainingD = useMemo(() => new Decimal(purchaseOrder.remaining), [purchaseOrder.remaining]);
  const parsedAmount = useMemo(() => {
    try {
      return amount.trim() ? new Decimal(amount.trim()) : null;
    } catch {
      return null;
    }
  }, [amount]);
  const isOverRemaining = parsedAmount !== null && parsedAmount.gt(remainingD);

  const quickPresets = useMemo(() => {
    const fixedCandidates = [1000, 5000, 10000].filter((v) => remainingD.gt(v));
    return fixedCandidates;
  }, [remainingD]);

  const setQuickAmount = (kind: 'full' | 'half' | 'fixed', fixedValue?: number) => {
    if (kind === 'full') setAmount(remainingD.toFixed(2));
    else if (kind === 'half') setAmount(remainingD.dividedBy(2).toFixed(2));
    else if (kind === 'fixed' && fixedValue != null) setAmount(String(fixedValue));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    // 同樣內容重送要用同一個 id：斷線時伺服器可能已經記帳，換新 id 再按一次就會記兩筆
    const content = JSON.stringify([amount, paidAt, paymentMethod, notes]);
    if (request.current?.content !== content) request.current = { content, id: crypto.randomUUID() };
    const clientRequestId = request.current.id;

    try {
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purchaseOrderId: purchaseOrder.id,
          amount,
          paidAt,
          paymentMethod,
          notes,
          clientRequestId,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? '付款失敗');
        setSubmitting(false);
        return;
      }
      onSuccess();
    } catch {
      setError(t.errors.network);
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={t.payables.registerPayment} maxWidth="sm:max-w-[460px]">
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* PO 資訊摘要 */}
        <div className="rounded-md bg-surface-2 px-4 py-3.5">
          <div className="font-semibold">
            {purchaseOrder.supplierName}
            {purchaseOrder.orderNumber ? (
              <span className="mono ml-2 text-sm font-normal text-text-3">
                · {purchaseOrder.orderNumber}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex items-baseline justify-between text-sm">
            <span className="text-text-3">未付餘額</span>
            <span className="num text-base font-bold text-danger">
              {formatTWD(purchaseOrder.remaining, true)}
            </span>
          </div>
        </div>

        {/* 付款金額 */}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-2">付款金額</label>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-text-3">NT$</span>
            <Input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              pattern="^\d+(\.\d{1,2})?$"
              className="num pl-12 text-xl font-bold"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setQuickAmount('full')}
              className="rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-text-2 transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-soft-text"
            >
              全額
            </button>
            <button
              type="button"
              onClick={() => setQuickAmount('half')}
              className="rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-text-2 transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-soft-text"
            >
              半額
            </button>
            {quickPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setQuickAmount('fixed', preset)}
                className="num rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-medium text-text-2 transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-soft-text"
              >
                {preset.toLocaleString('zh-TW')}
              </button>
            ))}
          </div>
          {isOverRemaining && (
            <p className="mt-1.5 text-xs font-medium text-danger">
              輸入金額超過未付餘額（{formatTWD(purchaseOrder.remaining, true)}）
            </p>
          )}
        </div>

        {/* 付款方式 — tile picker */}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-2">付款方式</label>
          <div className="grid grid-cols-3 gap-2">
            {METHOD_TILES.map((tile) => {
              const active = paymentMethod === tile.value;
              return (
                <button
                  key={tile.value}
                  type="button"
                  onClick={() => setPaymentMethod(tile.value)}
                  className={cn(
                    'flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-md border px-3 py-3 transition-colors',
                    active
                      ? 'border-brand bg-brand-soft text-brand-soft-text'
                      : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
                  )}
                >
                  <Icon name={tile.icon} size="sm" />
                  <span className="text-sm">{tile.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-2">付款日</label>
          <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} required />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-2">備註（選填）</label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="例如：分批付款第一筆" />
        </div>

        {error && (
          <div className="rounded-md border-l-4 border-l-danger bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}

        <div className="flex gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting} className="flex-1">
            {t.actions.cancel}
          </Button>
          <Button type="submit" disabled={submitting || isOverRemaining} className="flex-[1.5]">
            {submitting ? '處理中…' : '確認過帳'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
