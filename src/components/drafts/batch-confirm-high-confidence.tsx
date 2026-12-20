'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 「✨ 一鍵成批確認所有高信任」按鈕。
 *
 * 高信任 = confidenceLevel='high'（Gemini 自評 + server validators 雙保險）。
 *
 * 設計取捨（user 拍版）：不自動 confirm 進 CONFIRMED，仍走 PENDING_REVIEW。
 *   高信任 PO 集中在 inbox 頂端 + 此按鈕讓 user 一鍵清空，
 *   保留人工確認軌跡（會計查帳要的）但減負擔。
 */
export function BatchConfirmHighConfidence({
  highConfidenceIds,
}: {
  highConfidenceIds: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ confirmed: number; failed: number } | null>(null);

  if (highConfidenceIds.length === 0) return null;

  async function handle() {
    if (
      !confirm(
        `將「成批確認」${highConfidenceIds.length} 張高信任進貨單為 CONFIRMED。\n` +
          `這些單據經 Vision 自評 high + 業務規則驗證（發票號碼格式、統編 checksum、金額對拍）全部通過。\n\n` +
          `確認嗎？`,
      )
    ) {
      return;
    }
    setError(null);
    setDone(null);

    // API 一次最多 50 張
    const total = { confirmed: 0, failed: 0 };
    for (let i = 0; i < highConfidenceIds.length; i += 50) {
      const res = await fetch('/api/drafts/batch-confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: highConfidenceIds.slice(i, i + 50) }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error?.message ?? '批次確認失敗');
        break;
      }
      total.confirmed += json.data?.confirmed ?? 0;
      total.failed += json.data?.failed ?? 0;
    }
    setDone(total);
    startTransition(() => router.refresh());
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/30 bg-success-soft px-4 py-3">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-bold text-success"><Icon name="check" size="sm" className="inline-block align-text-bottom" /></span>
        <span className="text-text">
          有 <strong className="text-success">{highConfidenceIds.length}</strong> 張高信任進貨單可一鍵確認
        </span>
        {done && (
          <span className="ml-2 text-xs text-text-3">
            （已確認 {done.confirmed} 張{done.failed > 0 ? `、失敗 ${done.failed}` : ''}）
          </span>
        )}
        {error && <span className="ml-2 text-xs text-danger">{error}</span>}
      </div>
      <button
        type="button"
        onClick={handle}
        disabled={pending}
        className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md bg-success px-3.5 py-1.5 text-xs font-bold text-brand-fg shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? '確認中…' : `一鍵確認 ${highConfidenceIds.length} 張`}
      </button>
    </div>
  );
}
