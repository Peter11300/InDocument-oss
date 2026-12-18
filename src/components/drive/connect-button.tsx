'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 「同意並連結 Google Drive」按鈕。
 *
 * POST /api/drive/connect。失敗 (DRIVE_AUTH_INVALID) 時引導重新 OAuth。
 */
export function ConnectButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setError(null);
    try {
      const res = await fetch('/api/drive/connect', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        if (json.error?.code === 'DRIVE_AUTH_INVALID') {
          // 引導重新 OAuth
          window.location.href = '/api/auth/signin/google?prompt=consent';
          return;
        }
        setError(json.error?.message ?? '連結失敗');
        return;
      }
      startTransition(() => router.refresh());
    } catch (e) {
      setError(`錯誤：${(e as Error).message}`);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="inline-flex min-h-11 items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-fg shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-50"
      >
        <span>{pending ? '連結中…' : '同意並連結 Google Drive'}</span>
      </button>
      {error ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function DisconnectButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  async function handleClick() {
    if (!confirm('確定要解除 Google Drive 連結嗎？已建立的草稿單據會保留。')) return;
    await fetch('/api/drive/disconnect', { method: 'POST' });
    startTransition(() => router.refresh());
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending}
      className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-text-2 hover:bg-surface-2 disabled:opacity-50"
    >
      {pending ? '處理中...' : '解除連結'}
    </button>
  );
}
