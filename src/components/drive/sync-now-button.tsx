'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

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
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  async function handleClick() {
    setMsg(null);
    try {
      const res = await fetch('/api/drive/sync-now', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        setMsg(json.error?.message ?? '同步失敗');
        return;
      }
      const data = json.data;
      if (data.timeout) {
        setMsg('處理時間較長，背景繼續中...');
      } else {
        setMsg(
          `處理 ${data.processed} 張、失敗 ${data.failed} 張、略過 ${data.skipped} 張`,
        );
      }
      startTransition(() => router.refresh());
    } catch (e) {
      setMsg(`錯誤：${(e as Error).message}`);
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
