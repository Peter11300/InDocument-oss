/**
 * 請求被「連線重設」（ECONNRESET）時重試：`page.request.post(url, { ...IDLE_SAFE })`、`route.fetch(IDLE_SAFE)`。
 * Playwright 會重複使用連線，剛好撞上伺服器關掉閒置幾秒的連線，請求就送不到（在 CI 上偶發過，
 * 伺服器沒重啟、沒有錯誤；本機沒能重現）。Playwright 只對這種斷線重試，伺服器回的錯誤照樣會紅。
 */
export const IDLE_SAFE = { maxRetries: 2 };
