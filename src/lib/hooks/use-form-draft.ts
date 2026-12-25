'use client';

import { useEffect, useRef } from 'react';

/**
 * 表單草稿暫存：內容有變才寫入 localStorage，掛載時還原。
 *  - 250-300ms RTT + 老闆店裡的偶發網路抖動 → 表單填一半丟失成本太高
 *  - 送出成功後請呼叫 clear() 清除，之後這份表單不會再寫入
 */
export function useFormDraft<T>(
  key: string,
  state: T,
  setState: (v: T) => void,
  options?: { skipRestore?: boolean; debounceMs?: number },
) {
  const restoredRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearedRef = useRef(false);
  /** 這張單的編號；還原別的分頁或上次的暫存時沿用。清除時用它認是不是同一張單，送出時給伺服器防重複建單 */
  const idRef = useRef<string | undefined>(undefined);
  // 比內容、不比物件：呼叫端每次重畫都給新物件，照物件比會在內容沒變時也重寫，蓋掉另一個分頁的草稿
  const json = JSON.stringify(state);
  const initialRef = useRef<string | null>(json);

  // 還原（只跑一次）
  useEffect(() => {
    if (options?.skipRestore || restoredRef.current) return;
    restoredRef.current = true;
    idRef.current = crypto.randomUUID();
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { v: T; t: number; id?: string };
        // 24h 以上的草稿視為過期
        if (Date.now() - parsed.t < 24 * 60 * 60 * 1000) {
          idRef.current = parsed.id ?? idRef.current;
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
    // 剛打開、還沒動過的空白表單不存：另一個分頁會把它當成同一張單還原。動過之後就照存，清空也算
    if (json === initialRef.current) return;
    initialRef.current = null;
    // 送出成功到離開頁面之間表單還在畫面上，這時再寫入會把已經建好的單存回去
    if (!restoredRef.current || clearedRef.current) return;
    timerRef.current = setTimeout(() => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ v: JSON.parse(json), t: Date.now(), id: idRef.current }));
      } catch {
        // 配額滿了就放棄寫入，不影響表單
      }
    }, options?.debounceMs ?? 400);
    return () => clearTimeout(timerRef.current);
  }, [key, json, options?.debounceMs]);

  const clear = () => {
    clearedRef.current = true;
    clearTimeout(timerRef.current);
    try {
      // 暫存只有一份；另一個分頁正在填別張單時，存的是那邊的內容，要留著
      const raw = window.localStorage.getItem(key);
      if (raw && JSON.parse(raw).id === idRef.current) window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  };

  /** 使用者說這是另一張單：換編號。暫存裡的也要換，否則重新整理後又變回上一張，成功後也清不掉 */
  const renewId = () => {
    const old = idRef.current;
    idRef.current = crypto.randomUUID();
    try {
      const saved = JSON.parse(window.localStorage.getItem(key) ?? 'null');
      if (saved?.id === old) window.localStorage.setItem(key, JSON.stringify({ ...saved, id: idRef.current }));
    } catch {
      // ignore
    }
  };

  return { idRef, clear, renewId };
}
