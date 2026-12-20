'use client';

import { useState } from 'react';
import Decimal from 'decimal.js';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Icon, type IconName } from '@/components/ui/icon';
import { formatTWD, t } from '@/lib/i18n/zh-TW';
import { inferPaymentMethod, type PaymentTermLike } from '@/lib/po/payment-methods';
import { cn } from '@/lib/utils';
import { getTaiwanDateIso } from '@/lib/taiwan-time';

type Target = {
  id: string;
  supplierName: string;
  remaining: string;
  paymentTermType?: PaymentTermLike | null;
};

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

/**
 * 過帳 modal — 一鍵全額付款，支援單筆或批次。
 */
export function PostPaymentModal({
  targets,
  onClose,
  onSuccess,
}: {
  targets: Target[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [paidAt, setPaidAt] = useState(() => getTaiwanDateIso());
  const initialMethod = (() => {
    const types = new Set(targets.map((tg) => tg.paymentTermType ?? null));
    if (types.size === 1) return inferPaymentMethod([...types][0]);
    return '現金';
  })();
  const [paymentMethod, setPaymentMethod] = useState(initialMethod);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalAmount = targets
    .reduce((acc, x) => acc.plus(new Decimal(x.remaining)), new Decimal(0))
    .toFixed(2);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      // API 一次最多 50 張。中途失敗再按一次是安全的：已付清的會被略過
      for (let i = 0; i < targets.length; i += 50) {
        const res = await fetch('/api/payments/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paidAt,
            paymentMethod,
            items: targets.slice(i, i + 50).map((tg) => ({
              purchaseOrderId: tg.id,
              clientRequestId: crypto.randomUUID(),
            })),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          setError(json.error?.message ?? '過帳失敗');
          setSubmitting(false);
          return;
        }
      }
      onSuccess();
    } catch {
      setError(t.errors.network);
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={targets.length > 1 ? `批次過帳 (${targets.length} 筆)` : '一鍵過帳'}
      maxWidth="sm:max-w-[460px]"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="rounded-md bg-surface-2 px-4 py-3.5 text-sm">
          {targets.length === 1 ? (
            <>
              <div className="font-semibold">{targets[0].supplierName}</div>
              <div className="mt-1 flex items-baseline justify-between text-sm">
                <span className="text-text-3">未付餘額</span>
                <span className="num text-base font-bold text-danger">
                  {formatTWD(targets[0].remaining, true)}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="mb-2 max-h-32 space-y-1 overflow-y-auto">
                {targets.map((tg) => (
                  <div key={tg.id} className="flex justify-between text-xs">
                    <span className="text-text-2">{tg.supplierName}</span>
                    <span className="num text-text-3">{formatTWD(tg.remaining, true)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-t border-border pt-2 font-semibold">
                <span>合計</span>
                <span className="num text-danger">{formatTWD(totalAmount, true)}</span>
              </div>
            </>
          )}
        </div>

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

        {error && (
          <div className="rounded-md border-l-4 border-l-danger bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}

        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting} className="flex-1">
            {t.actions.cancel}
          </Button>
          <Button type="submit" disabled={submitting} className="flex-[1.5]">
            {submitting ? '處理中…' : '確認過帳'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
