'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { apiSend, errorMessage, serverReachable } from '@/lib/api/client';

/**
 * 單張 DRAFT 的「確認 / 捨棄」按鈕。
 * 點 → 鎖住兩個按鈕 → 成功就 router.refresh()，失敗（含斷網）顯示原因。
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
  const [refreshing, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = submitting || refreshing;

  async function send(action: 'confirm' | 'discard') {
    setSubmitting(true);
    setError(null);
    try {
      await apiSend(`/api/drafts/${draftId}/${action}`, 'POST');
      startTransition(() => router.refresh());
    } catch (e) {
      setError(errorMessage(e));
      // 可能是伺服器做完了、只有回應斷線，或另一個分頁先按了：更新清單才知道這張還在不在
      if (await serverReachable()) startTransition(() => router.refresh());
    } finally {
      setSubmitting(false);
    }
  }

  function handleDiscard() {
    if (confirm('確定要捨棄這張草稿？30 天內可從資料庫復原。')) void send('discard');
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => send('confirm')}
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
      {error ? <span role="alert" className="text-xs text-danger">{error}</span> : null}
    </div>
  );
}
