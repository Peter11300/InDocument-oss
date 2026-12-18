/**
 * Per-test-file setup — 跑在每個 test 檔頂部。
 *  - 確認 DATABASE_URL 已被 globalSetup 設好
 *  - 每個測試前清空業務 table
 */
import { afterAll, beforeAll, beforeEach, vi } from 'vitest';

// 必須在 import prisma 與其他 module 前 mock，避免 next-auth import chain 在 vitest 解析失敗
vi.mock('@/lib/auth.config', () => ({
  authConfig: { providers: [] },
}));
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => null),
  handlers: {},
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('@/lib/env', () => ({
  env: new Proxy(
    {},
    {
      get: (_target, key: string) =>
        key === 'NODE_ENV' ? process.env.NODE_ENV ?? 'test' : process.env[key] ?? '',
    },
  ),
}));

let _testUser: { id: string; name: string; email: string } | null = null;
export function _setTestUser(u: typeof _testUser) {
  _testUser = u;
}
vi.mock('@/lib/require-user', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: vi.fn(async () => {
      if (!_testUser) {
        throw new UnauthorizedError('No test user; call setTestUser first');
      }
      return _testUser;
    }),
  };
});

import { prisma } from '@/lib/prisma';

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      '[integration] DATABASE_URL not set — globalSetup 沒跑？確認 vitest.integration.config.ts 有 globalSetup',
    );
  }
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`
    TRUNCATE
      "api_budget_counters",
      "audit_logs",
      "payments",
      "purchase_items",
      "purchase_orders",
      "attachments",
      "suppliers",
      "users",
      "accounts",
      "sessions",
      "verification_tokens"
    RESTART IDENTITY CASCADE
  `);
});
