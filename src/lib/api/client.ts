/** 前端呼叫自家 API。伺服器說明的原因會放進 Error，畫面直接顯示 e.message。 */

import { t } from '@/lib/i18n/zh-TW';

/**
 * 錯誤回應要給使用者看的那句話。欄位驗證失敗時 message 只有籠統的「輸入資料驗證失敗」，
 * 真正的原因在 details（zod flatten）；沒寫中文說明的（zod 內建英文訊息）就用籠統那句。
 */
export function responseError(json: unknown, status: number): string {
  const error = (json as { error?: { message?: string; details?: unknown } } | null)?.error;
  const details = error?.details as { formErrors?: string[]; fieldErrors?: Record<string, string[]> } | undefined;
  const reasons = [...(details?.formErrors ?? []), ...Object.values(details?.fieldErrors ?? {}).flat()];
  return (
    reasons.find((r) => /[\u4e00-\u9fff]/.test(r)) ??
    error?.message ??
    `伺服器沒有正常回應（${status}），請稍後再試`
  );
}

export async function apiSend<T = unknown>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error(t.errors.network);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(responseError(json, res.status));
  return json.data as T;
}

/**
 * 失敗之後要 router.refresh() 之前先問：連得到伺服器嗎？
 * 斷網時重新整理，Next.js 會整頁換成瀏覽器的錯誤頁，剛顯示的失敗原因就不見了。
 */
export async function serverReachable(): Promise<boolean> {
  // 不用 AbortSignal.timeout：iOS 15 沒有，會變成永遠回「連不到」
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    return (await fetch('/api/health', { cache: 'no-store', signal: ctrl.signal })).ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : '發生錯誤，請再試一次');
