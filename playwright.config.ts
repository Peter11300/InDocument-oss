import { defineConfig, devices } from '@playwright/test';

/**
 * E2E 設定：
 *  - globalSetup 啟 testcontainer + migrate + seed user，把 DATABASE_URL 寫入 ENV
 *  - webServer 啟 next dev（讀 globalSetup 設好的 DATABASE_URL）
 *  - 各 spec 用 storageState 直接帶入 session cookie，跳過真實 Google OAuth
 */
export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './tests/e2e/.results',

  fullyParallel: false,
  workers: 1,
  retries: 0,
  // E2E 跑在 next dev：每一頁第一次打開都要現場編譯，CI 慢的時候超過預設的 5 秒，
  // 網址還沒換就被判失敗。頁面真的壞掉時仍會失敗，只是晚一點。
  // CI 第一次編譯進貨單明細頁實測要 14 秒多，15 秒不夠用
  timeout: 60_000,
  expect: { timeout: 30_000 },

  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? 3010}`,
    storageState: 'tests/e2e/.auth/user.json',
    trace: 'retain-on-failure', // retries 是 0，用 on-first-retry 永遠不會有記錄
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',

  // ⚠️ 不用 webServer：globalSetup 自己 spawn next dev（避免 globalSetup 與
  // webServer 互等的 deadlock）。globalTeardown 會 SIGKILL 它。

  reporter: [
    ['list'],
    ['html', { outputFolder: 'tests/e2e/.report', open: 'never' }],
  ],
});
