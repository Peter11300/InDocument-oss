import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    // 只跑 unit tests，不掃 tests/integration（後者用 vitest.integration.config.ts）
    include: ['src/**/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
    exclude: ['node_modules', 'tests/integration'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/lib/**/*.ts'],
      exclude: [
        'src/lib/**/__tests__/**',
        // 純基建 / 第三方 SDK 整合，靠 integration tests 覆蓋
        'src/lib/auth.ts',
        'src/lib/auth.config.ts',
        'src/lib/env.ts',
        'src/lib/require-user.ts',
        'src/lib/prisma.ts',
        'src/lib/storage-minio.ts',
        'src/lib/hooks/**', // localStorage hook 需 jsdom，獨立另測
        // v1.2 Drive 自動同步：SDK wrappers / orchestrator 由 integration test 覆蓋
        'src/lib/drive/oauth-client.ts', // googleapis OAuth client + DB 查詢
        'src/lib/drive/download-file.ts', // 1-line files.get(alt=media) wrapper
        'src/lib/drive/sync.ts', // orchestrator，整合多個服務（Drive + MinIO + Gemini + DB）
        'src/lib/extract/gemini-extractor.ts', // @google/generative-ai SDK wrapper
      ],
      thresholds: {
        // 整體門檻（不到會 fail）
        lines: 80,
        functions: 80,
        statements: 80,
        branches: 80,
        // payable.ts 維持 90% 門檻（核心金額邏輯）
        'src/lib/payable.ts': {
          lines: 90,
          functions: 90,
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
