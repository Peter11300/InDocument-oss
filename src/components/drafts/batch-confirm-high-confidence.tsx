'use client';

import { Icon } from '@/components/ui/icon';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { apiSend, errorMessage, serverReachable } from '@/lib/api/client';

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
  const [refreshing, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = submitting || refreshing;
  const [done, setDone] = useState<{ confirmed: number; failed: number } | null>(null);
  // 斷網時清單還沒更新，已經確認的不要再送一次
  const [confirmedIds, setConfirmedIds] = useState<string[]>([]);
  const ids = highConfidenceIds.filter((id) => !confirmedIds.includes(id));

  if (highConfidenceIds.length === 0) return null;

  async function handle() {
    if (
      !confirm(
        `將「成批確認」${ids.length} 張高信任進貨單為 CONFIRMED。\n` +
          `這些單據經 Vision 自評 high + 業務規則驗證（發票號碼格式、統編 checksum、金額對拍）全部通過。\n\n` +
          `確認嗎？`,
      )
    ) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setDone(null);

    // API 一次最多 50 張
    const total = { confirmed: 0, failed: 0 };
    let canRefresh = true;
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const batch = await apiSend<typeof total & { results: { id: string; status: string }[] }>(
          '/api/drafts/batch-confirm',
          'POST',
          { ids: ids.slice(i, i + 50) },
        );
        total.confirmed += batch.confirmed;
        total.failed += batch.failed;
        setDone({ ...total });
        setConfirmedIds((prev) => [...prev, ...batch.results.filter((r) => r.status === 'confirmed').map((r) => r.id)]);
      }
    } catch (e) {
      setError(errorMessage(e));
      canRefresh = await serverReachable();
    } finally {
      setSubmitting(false);
    }
    if (canRefresh) startTransition(() => router.refresh());
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/30 bg-success-soft px-4 py-3">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-bold text-success"><Icon name="check" size="sm" className="inline-block align-text-bottom" /></span>
        <span className="text-text">
          有 <strong className="text-success">{ids.length}</strong> 張高信任進貨單可一鍵確認
        </span>
        {done && (
          <span className="ml-2 text-xs text-text-3">
            （已確認 {done.confirmed} 張{done.failed > 0 ? `、失敗 ${done.failed}` : ''}）
          </span>
        )}
        {error && <span role="alert" className="ml-2 text-xs text-danger">{error}</span>}
      </div>
      <button
        type="button"
        onClick={handle}
        disabled={pending}
        className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md bg-success px-3.5 py-1.5 text-xs font-bold text-brand-fg shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? '確認中…' : `一鍵確認 ${ids.length} 張`}
      </button>
    </div>
  );
}
