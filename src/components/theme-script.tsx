/**
 * 在 React hydration 前同步套用 theme，避免亮/暗閃爍。
 * 偏好順序：localStorage > 'light'（預設亮色，使用者主動切換後才記住）
 *
 * 不跟 OS prefers-color-scheme 是因為老闆使用情境多在白天店裡，
 * 數字密集的看板亮色更易讀。
 *
 * 主色由 globals.css 統一定義，不開放使用者覆寫；
 * 舊版的 indoc-brand localStorage 鍵已忽略。
 */
const THEME_INIT = `
(function() {
  try {
    var stored = localStorage.getItem('indoc-theme');
    var theme = stored === 'dark' || stored === 'light' ? stored : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    var fs = parseFloat(localStorage.getItem('indoc-fs') || '1');
    if (fs >= 0.9 && fs <= 1.2) {
      document.documentElement.style.setProperty('--reading-scale', String(fs));
    }
  } catch (e) {}
})();
`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />;
}
