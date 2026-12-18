'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 單張 DRAFT 的「確認 / 捨棄」按鈕。
 * 樂觀 UI：點 → optimistic disable → router.refresh()。
 */
export function DraftActions({
  draftId,
  canConfirm,
}: {
  draftId: string;
  /** false 時 confirm 按鈕 disabled（如 supplier=placeholder） */
  canConfirm: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setError(null);
    const res = await fetch(`/api/drafts/${draftId}/confirm`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error?.message ?? '確認失敗');
      return;
    }
    startTransition(() => router.refresh());
  }

  async function handleDiscard() {
    if (!confirm('確定要捨棄這張草稿？30 天內可從資料庫復原。')) return;
    setError(null);
    const res = await fetch(`/api/drafts/${draftId}/discard`, { method: 'POST' });
    if (!res.ok) {
      const json = await res.json();
      setError(json.error?.message ?? '捨棄失敗');
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleConfirm}
          disabled={pending || !canConfirm}
          title={canConfirm ? '轉成正式進貨單' : '請先設定正確的供應商'}
          className="inline-flex items-center gap-1 rounded-md border border-success/25 bg-success-soft px-2.5 py-1.5 text-xs font-semibold text-success transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon name="check" size="sm" className="inline-block align-text-bottom" /> 確認
        </button>
        <a
          href={`/purchase-orders/${draftId}`}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:bg-border"
        >
          編輯
        </a>
        <button
          type="button"
          onClick={handleDiscard}
          disabled={pending}
          className="inline-flex items-center gap-1 rounded-md border border-danger/25 bg-danger-soft px-2.5 py-1.5 text-xs font-semibold text-danger transition-opacity hover:opacity-85 disabled:opacity-50"
        >
          捨棄
        </button>
      </div>
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </div>
  );
}
