import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Integration tests config — 真 PostgreSQL（透過 testcontainers）跑每個 API endpoint。
 *
 * 與 unit tests（vitest.config.ts）分開的原因：
 *  - 啟動慢（每跑一次需要 spin up Postgres container）
 *  - 需要 Docker daemon
 *  - sequential（避免資料污染）
 *  - 較長 timeout
 *
 * 跑法：
 *   1. 啟動 Docker Desktop
 *   2. npm run test:integration
 *
 * 也支援 INTEGRATION_DB_URL 環境變數連既有 Postgres（CI / dev 局部跑）。
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['tests/integration/setup.ts'],
    globalSetup: ['tests/integration/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000, // testcontainer 啟動 + migrate
    pool: 'forks',
    poolOptions: {
      forks: {
        singleFork: true, // sequential，所有測試共用同一個 testcontainer
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
