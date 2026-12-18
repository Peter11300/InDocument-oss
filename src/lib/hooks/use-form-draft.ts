'use client';

import { useEffect, useRef } from 'react';

/**
 * 表單草稿暫存：每次 state 變動寫入 localStorage，掛載時還原。
 *  - 250-300ms RTT + 老闆店裡的偶發網路抖動 → 表單填一半丟失成本太高
 *  - 送出成功後請呼叫 clear() 清除
 */
export function useFormDraft<T>(
  key: string,
  state: T,
  setState: (v: T) => void,
  options?: { skipRestore?: boolean; debounceMs?: number },
) {
  const restoredRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 還原（只跑一次）
  useEffect(() => {
    if (options?.skipRestore || restoredRef.current) return;
    restoredRef.current = true;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { v: T; t: number };
        // 24h 以上的草稿視為過期
        if (Date.now() - parsed.t < 24 * 60 * 60 * 1000) {
          setState(parsed.v);
        } else {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // 解析失敗就忽略，不要打斷使用者
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // 寫入（debounce 避免每次按鍵都寫）
  useEffect(() => {
    if (!restoredRef.current) return;
    const ms = options?.debounceMs ?? 400;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ v: state, t: Date.now() }));
      } catch {
        // 配額滿了就放棄寫入，不影響表單
      }
    }, ms);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [key, state, options?.debounceMs]);

  const clear = () => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  };

  return { clear };
}
