'use client';

import { Icon } from '@/components/ui/icon';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { serverReachable } from '@/lib/api/client';

/**
 * 「📤 上傳收據」按鈕。
 *
 * 點按 → 開啟手機相機 / 桌機檔案選擇器 → 直接 POST 到 Drive 收據資料夾。
 * 上傳完不立即建單，由下次 cron 自動辨識；同時也可以接 sync-now 立即觸發。
 *
 * 設計：手機優先 — `accept="image/*" capture="environment"` 讓手機跳出相機；
 * 桌機則退回一般檔案選擇器。同時支援多檔上傳（佇列上傳、不阻塞 UI）。
 *
 * 進度顯示：每檔用 XMLHttpRequest 拿真實上傳 progress（fetch 沒 progress event），
 * 整體進度條 = (已完成檔數 / 總檔) + 當前檔案的小數百分比。
 */
export function QuickUploadButton({ className }: { className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
    /** 當前檔上傳百分比 0-100 */
    fileProgress: number;
    fileName: string;
  } | null>(null);
  const [doneMsg, setDoneMsg] = useState<{ ok: number; fail: number; firstError?: string } | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);

  function uploadOne(
    file: File,
    onProgress: (pct: number) => void,
  ): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/drive/upload');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress((e.loaded / e.total) * 100);
      };
      xhr.onload = () => {
        try {
          const json = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300 && json.ok) {
            resolve({ ok: true });
          } else {
            resolve({ ok: false, error: json.error?.message ?? `HTTP ${xhr.status}` });
          }
        } catch {
          resolve({ ok: false, error: `解析回應失敗 (${xhr.status})` });
        }
      };
      xhr.onerror = () => resolve({ ok: false, error: '網路錯誤' });
      const fd = new FormData();
      fd.append('file', file);
      xhr.send(fd);
    });
  }

  async function handleFiles(files: FileList) {
    setDoneMsg(null);
    let ok = 0;
    let fail = 0;
    const errors: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress({ current: i + 1, total: files.length, fileProgress: 0, fileName: file.name });
      const r = await uploadOne(file, (pct) =>
        setProgress((prev) => (prev ? { ...prev, fileProgress: pct } : prev)),
      );
      if (r.ok) ok += 1;
      else {
        fail += 1;
        if (r.error) errors.push(`${file.name}: ${r.error}`);
      }
    }

    setProgress(null);
    setDoneMsg({ ok, fail, firstError: errors[0] });
    if (fail === 0 || (await serverReachable())) startTransition(() => router.refresh());
  }

  const busy = progress !== null;
  // overall 0-100：(已完成檔 + 當前檔的小數) / 總檔
  const overallPct = progress
    ? Math.min(
        100,
        ((progress.current - 1) / progress.total) * 100 + progress.fileProgress / progress.total,
      )
    : 0;

  return (
    <div className="flex flex-col items-stretch gap-1.5 sm:flex-row sm:items-center">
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
          // 清掉 value 以便連續上傳同檔名
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy || pending}
        className={
          className ??
          'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-bold text-brand-fg shadow-sm transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60'
        }
        title="從相機拍照或選擇檔案上傳"
      >
        <Icon name={busy ? 'clock' : 'upload'} size="sm" />
        {busy ? '上傳中…' : '上傳收據'}
      </button>

      {/* 上傳中：進度條 + 狀態文字 */}
      {progress && (
        <div className="min-w-0 flex-1 sm:ml-2" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-text-2">
              {progress.current}/{progress.total}　{progress.fileName}
            </span>
            <span className="num shrink-0 text-text-3">{Math.round(overallPct)}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full bg-brand transition-all duration-200 ease-out"
              style={{ width: `${overallPct}%` }}
            />
          </div>
        </div>
      )}

      {/* 完成：結果訊息 */}
      {!progress && doneMsg && (
        <span
          className={
            doneMsg.fail === 0
              ? 'text-xs text-success sm:ml-2'
              : 'text-xs text-warning sm:ml-2'
          }
          role="status"
          aria-live="polite"
        >
          {doneMsg.fail === 0
            ? `已上傳 ${doneMsg.ok} 張，下次同步會自動辨識`
            : `完成：${doneMsg.ok} 張成功、${doneMsg.fail} 張失敗${doneMsg.firstError ? `（${doneMsg.firstError}）` : ''}`}
        </span>
      )}
    </div>
  );
}

/**
 * 「📂 開啟 Drive 資料夾」連結按鈕。
 * 直接打開 user 的「InDocument 收據」folder（新分頁）。
 * 如果沒 folderId 就降級為「前往設定」連結。
 */
export function OpenDriveFolderLink({
  folderId,
  className,
}: {
  folderId: string | null;
  className?: string;
}) {
  if (!folderId) {
    return (
      <a
        href="/settings/drive"
        className={
          className ??
          'inline-flex items-center gap-1 text-sm text-text-2 hover:text-text'
        }
      >
        <Icon name="settings" size="sm" className="inline-block align-text-bottom" /> 設定 Drive
      </a>
    );
  }
  return (
    <a
      href={`https://drive.google.com/drive/folders/${folderId}`}
      target="_blank"
      rel="noopener noreferrer"
      className={
        className ??
        'inline-flex items-center gap-1 text-sm text-text-2 hover:text-text'
      }
      title="在新分頁開啟 Google Drive 收據資料夾"
    >
      <Icon name="folder" size="sm" className="inline-block align-text-bottom" /> 開啟 Drive 資料夾 <Icon name="external" size="sm" className="inline-block align-text-bottom" />
    </a>
  );
}
