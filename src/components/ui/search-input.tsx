'use client';

import { useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type Ref } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
};

/**
 * 搜尋／篩選用的輸入框。**所有「打字就查」的欄位一律用這個，不要直接寫 <input>**（searchInputGuard 測試會擋）。
 *
 * 為什麼（2026-12-14，另一套系統的現場回報「打字會直接變成注音查詢，沒辦法好好打字」）：
 * 1. 注音選字前，框裡是「ㄏㄡ」這種半成品。拿去查只會把清單清空，所以組字完成才往外送。
 * 2. 值若存在網址（或任何晚一步才回來的地方），React 會先把框改回舊字，瀏覽器就中斷組字，
 *    「後壁」變成「ㄏㄏㄡ後後ㄅ後壁」。所以框裡的字自己留一份，不等外面繞回來。
 * 3. 選字用的 Enter、方向鍵不是在操作頁面，組字中的按鍵不往外傳。
 */
export function SearchInput({ value, onValueChange, onCompositionStart, onCompositionEnd, onBlur, onKeyDown, ...rest }: Props) {
  const [draft, setDraft] = useState(value);
  const composing = useRef(false);
  /** 已經送出、還沒從 value 繞回來的值 */
  const sent = useRef<string[]>([]);

  // 外面改了值（清除篩選、上一頁）才跟著換；自己送出去又繞回來的不算，否則打得快會被舊值蓋掉
  useEffect(() => {
    const i = sent.current.indexOf(value);
    if (i >= 0) {
      sent.current = sent.current.slice(i + 1);
    } else {
      sent.current = [];
      setDraft(value);
    }
  }, [value]);

  function commit(next: string) {
    if (next === (sent.current[sent.current.length - 1] ?? value)) return;
    sent.current.push(next);
    onValueChange(next);
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    setDraft(e.target.value);
    // Android 鍵盤打英文、數字也算「組字中」，要等按空白才結束；純英數沒有半成品的問題，照常即時查
    const typing = (e.nativeEvent as InputEvent).data ?? '';
    if (composing.current && /[^\x20-\x7e]/.test(typing)) return;
    commit(e.target.value);
  }

  return (
    <input
      {...rest}
      value={draft}
      onChange={handleChange}
      onKeyDown={(e) => {
        if (!e.nativeEvent.isComposing) onKeyDown?.(e);
      }}
      onCompositionStart={(e) => {
        composing.current = true;
        onCompositionStart?.(e);
      }}
      onCompositionEnd={(e) => {
        composing.current = false;
        commit(e.currentTarget.value);
        onCompositionEnd?.(e);
      }}
      onBlur={(e) => {
        // 切 app、收鍵盤時不一定會有 compositionend，不補送的話剛打的字永遠查不到
        composing.current = false;
        commit(e.currentTarget.value);
        onBlur?.(e);
      }}
    />
  );
}
