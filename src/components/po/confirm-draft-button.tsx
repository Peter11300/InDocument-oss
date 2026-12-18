'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

export function ConfirmDraftButton({ purchaseOrderId }: { purchaseOrderId: string }) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handle = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/purchase-orders/${purchaseOrderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmDraft: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? '確認失敗');
        setSubmitting(false);
        return;
      }
      router.refresh();
    } catch {
      setError('網路錯誤');
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        onClick={handle}
        disabled={submitting}
        title="把草稿轉為正式進貨單（不影響付款狀態）"
      >
        <Icon name="check" size="sm" />
        {submitting ? '處理中…' : '確認建立'}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
