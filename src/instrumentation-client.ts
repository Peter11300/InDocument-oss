// Next.js 在任何畫面程式之前執行這支（瀏覽器端）。
//
// iOS 15.4 以前沒有 crypto.randomUUID；用 http:// 加 IP 開站（沒有 HTTPS、也不是 localhost）時，任何瀏覽器都沒有。
// 少了它，跳提示、登記付款都會出錯，建單其實成功卻顯示失敗，再按一次就多一張。
// 在這裡補一次，畫面程式照常用 crypto.randomUUID()，不必每處各寫替代寫法。
if (!crypto.randomUUID) {
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40; // 第 4 版
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

export {};
