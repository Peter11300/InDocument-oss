'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { apiSend, errorMessage } from '@/lib/api/client';

/**
 * 「🔄 立即同步」按鈕。觸發 POST /api/drive/sync-now。
 * 顯示處理中狀態 + toast-like 訊息。
 */
export function SyncNowButton({
  className,
}: {
  className?: string;
}) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const pending = submitting || refreshing;

  async function handleClick() {
    setSubmitting(true);
    setMsg(null);
    try {
      const data = await apiSend<{ timeout?: boolean; processed?: number; failed?: number; skipped?: number }>(
        '/api/drive/sync-now',
        'POST',
      );
      if (data.timeout) {
        setMsg('處理時間較長，背景繼續中...');
      } else {
        setMsg(
          `處理 ${data.processed} 張、失敗 ${data.failed} 張、略過 ${data.skipped} 張`,
        );
      }
      startTransition(() => router.refresh());
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-text shadow-sm transition-colors hover:bg-surface-2 disabled:opacity-50"
      >
        <Icon name="sync" size="sm" className={pending ? 'motion-safe:animate-spin' : undefined} />
        <span>{pending ? '同步中…' : '立即同步'}</span>
      </button>
      {msg ? (
        <p className="mt-2 text-xs text-text-2" role="status">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
