/**
 * Vitest globalSetup — 在任何 test 檔載入前執行一次。
 *
 * 1. 啟動 Postgres testcontainer（或用 INTEGRATION_DB_URL）
 * 2. 設 process.env.DATABASE_URL（這是必須在 prisma import 前完成的關鍵）
 * 3. 跑 prisma migrate deploy
 *
 * teardown 在所有 test 結束後 stop container。
 */
import { execSync } from 'child_process';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';

let container: StartedPostgreSqlContainer | null = null;

export async function setup() {
  if (process.env.INTEGRATION_DB_URL) {
    process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
    console.log('[integration] 使用既有 DB');
  } else {
    console.log('[integration] 啟動 Postgres testcontainer...');
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('erp_test')
      .withUsername('erp')
      .withPassword('erp_test_password')
      .start();
    process.env.DATABASE_URL = container.getConnectionUri();
    console.log('[integration] testcontainer up');
  }

  // 補上 env.ts 必填項，讓 lib/env.ts 在被某些 route handler 透過 import chain 觸發時不會 throw
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'integration-test-secret-min-16-chars';
  process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || 'test-client-secret';
  process.env.MINIO_ENDPOINT = process.env.MINIO_ENDPOINT || 'http://localhost:9000';
  process.env.MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY || 'minioadmin';
  process.env.MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY || 'minioadmin12345';
  process.env.MINIO_BUCKET = process.env.MINIO_BUCKET || 'receipts';

  console.log('[integration] 跑 prisma migrate deploy...');
  execSync('npx prisma migrate deploy', {
    env: process.env,
    stdio: 'inherit',
  });
  console.log('[integration] migrations applied');

  // 把 DATABASE_URL 透過 provide 傳給所有 worker（vitest 機制）
  return {
    DATABASE_URL: process.env.DATABASE_URL,
  };
}

export async function teardown() {
  if (container) {
    await container.stop();
    console.log('[integration] testcontainer stopped');
  }
}
