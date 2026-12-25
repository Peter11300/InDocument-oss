'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { serverReachable } from '@/lib/api/client';

/**
 * 免 Google Drive OAuth 的「拍照 / 上傳收據直接辨識」按鈕。
 * 呼叫 POST /api/receipts/upload：即時壓縮存 MinIO + Gemini Vision 辨識建立待確認進貨單。
 */
export function DirectReceiptUpload({
  disabled = false,
  quotaRemaining,
  quotaLimit,
}: {
  disabled?: boolean;
  quotaRemaining?: number;
  quotaLimit?: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
    phase: 'uploading' | 'analyzing';
    pct: number;
  } | null>(null);

  function uploadOne(
    file: File,
    onProgress: (pct: number, phase: 'uploading' | 'analyzing') => void,
  ): Promise<{ ok: boolean; recognized?: boolean; error?: string }> {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/receipts/upload');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const pct = Math.min(99, (e.loaded / e.total) * 100);
          onProgress(pct, pct >= 95 ? 'analyzing' : 'uploading');
        }
      };
      xhr.upload.onload = () => onProgress(100, 'analyzing');
      xhr.onload = () => {
        try {
          const json = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300 && json.ok) {
            resolve({ ok: true, recognized: json.data?.recognized });
          } else {
            resolve({ ok: false, error: json.error?.message ?? `HTTP ${xhr.status}` });
          }
        } catch {
          resolve({ ok: false, error: `解析回應失敗 (${xhr.status})` });
        }
      };
      xhr.onerror = () => resolve({ ok: false, error: '網路連線錯誤' });
      const fd = new FormData();
      fd.append('file', file);
      xhr.send(fd);
    });
  }

  async function handleFiles(files: FileList) {
    let okCount = 0;
    let failCount = 0;
    let firstError: string | undefined;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress({
        current: i + 1,
        total: files.length,
        fileName: file.name,
        phase: 'uploading',
        pct: 0,
      });
      const r = await uploadOne(file, (pct, phase) =>
        setProgress((prev) => (prev ? { ...prev, pct, phase } : prev)),
      );
      if (r.ok) {
        okCount += 1;
      } else {
        failCount += 1;
        if (!firstError && r.error) firstError = r.error;
      }
    }

    setProgress(null);
    if (okCount > 0 && failCount === 0) {
      toast.success(`已完成 ${okCount} 張收據辨識，請於下方確認`);
    } else if (okCount > 0 && failCount > 0) {
      toast.info(`完成 ${okCount} 張、${failCount} 張失敗（${firstError ?? '請稍後再試'}）`);
    } else if (failCount > 0) {
      toast.error(firstError ?? '辨識失敗，請稍後再試');
    }
    if (failCount === 0 || (await serverReachable())) startTransition(() => router.refresh());
  }

  const busy = progress !== null;

  return (
    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) handleFiles(files);
          e.target.value = '';
        }}
      />

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || busy || pending}
        className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-fg shadow-sm transition-all duration-150 hover:bg-brand-hover active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60"
        title="直接拍照或選擇發票圖片進行 AI 辨識（免連結 Google Drive）"
      >
        {busy ? (
          <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : (
          <Icon name="camera" size="sm" />
        )}
        <span>{busy ? '辨識處理中…' : '拍照／上傳收據辨識'}</span>
      </button>

      {progress ? (
        <div className="min-w-0 flex-1 sm:max-w-xs" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-text-2">
              {progress.current}/{progress.total} ·{' '}
              {progress.phase === 'analyzing' ? 'AI 辨識中…' : progress.fileName}
            </span>
            <span className="num shrink-0 text-text-3">{Math.round(progress.pct)}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full bg-brand transition-all duration-200"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      ) : quotaRemaining !== undefined && quotaLimit !== undefined ? (
        <span className="text-xs text-text-3">
          今日剩餘辨識額度 <strong className="num text-text-2">{quotaRemaining}</strong> / {quotaLimit} 張
        </span>
      ) : null}
    </div>
  );
}
