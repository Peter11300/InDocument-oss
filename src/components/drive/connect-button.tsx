'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { apiSend, errorMessage, responseError } from '@/lib/api/client';
import { t } from '@/lib/i18n/zh-TW';

/**
 * 重新走一次 Google 授權，回來後同步自動接續。
 * 不能用網址直接導到 /api/auth/signin/google：Auth.js v5 只收 POST，GET 會變成 Configuration 錯誤頁。
 * loginHint 讓 Google 預選同一個帳號，免得選錯而連到別的雲端硬碟。
 */
const reauthorize = (loginHint?: string) =>
  signIn('google', { callbackUrl: '/settings/drive' }, loginHint ? { login_hint: loginHint } : undefined);

export function ReconnectButton({ email }: { email?: string }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setFailed(false);
          try {
            await reauthorize(email);
          } catch {
            setFailed(true);
          } finally {
            setPending(false);
          }
        }}
        className="inline-flex min-h-11 items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-fg shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-50"
      >
        {pending ? '前往 Google…' : '重新連結 Google Drive'}
      </button>
      {failed && <p role="alert" className="mt-2 text-sm text-danger">連不上，請確認網路後再按一次。</p>}
    </div>
  );
}

/**
 * 「同意並連結 Google Drive」按鈕。
 *
 * POST /api/drive/connect。失敗 (DRIVE_AUTH_INVALID) 時引導重新 OAuth。
 */
export function ConnectButton({ email }: { email?: string }) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = submitting || refreshing;

  async function handleClick() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/drive/connect', { method: 'POST' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (json?.error?.code === 'DRIVE_AUTH_INVALID') {
          await reauthorize(email);
          return;
        }
        setError(responseError(json, res.status));
        return;
      }
      startTransition(() => router.refresh());
    } catch {
      setError(t.errors.network);
    } finally {
      setSubmitting(false);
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
  const [refreshing, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = submitting || refreshing;

  async function handleClick() {
    if (!confirm('確定要解除 Google Drive 連結嗎？已建立的草稿單據會保留。')) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiSend('/api/drive/disconnect', 'POST');
      startTransition(() => router.refresh());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-text-2 hover:bg-surface-2 disabled:opacity-50"
      >
        {pending ? '處理中...' : '解除連結'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
