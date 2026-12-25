'use client';

import { useEffect, useState } from 'react';

/** 資料到了之後幾毫秒各推一次；第一次通常就夠，後面兩次是給很忙的手機 */
const NUDGE_AFTER_MS = [50, 300, 1000];

/**
 * 讓重新整理與換頁的結果一定畫得出來。
 *
 * router.refresh() 之後，伺服器的新資料已經到了，畫面卻偶爾停在舊的（Next.js 15.5.15 與 15.5.31 實測都會）：
 * React 漏掉「資料到了」的通知，要等頁面上任何一處有狀態更新才會重試。
 * 例：刪除付款後，要等提示訊息消失那一刻，付款才從畫面上不見；沒有提示訊息的就一直停在舊資料。
 * 這裡看到伺服器元件的回應（網址帶 _rsc）下載完成，就做一次空的狀態更新，讓 React 重試。
 * ponytail: 繞過框架的 bug；升級 Next.js 大版本後，拿掉它把 void-and-return 連跑 10 次，都過就可以刪。
 */
export function RscNudge() {
  const [, nudge] = useState(0);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const observer = new PerformanceObserver((list) => {
      if (!list.getEntries().some((e) => e.name.includes('_rsc='))) return;
      for (const ms of NUDGE_AFTER_MS) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          nudge((n) => n + 1);
        }, ms);
        timers.add(timer);
      }
    });
    observer.observe({ type: 'resource' });
    return () => {
      observer.disconnect();
      timers.forEach(clearTimeout);
    };
  }, []);

  return null;
}
