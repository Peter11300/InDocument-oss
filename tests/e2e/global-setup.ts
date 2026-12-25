/**
 * E2E globalSetup — 一個 setup 包辦：
 *  1. 啟 Postgres testcontainer
 *  2. migrate + seed user
 *  3. 直接 spawn next dev（帶 testcontainer 動態 port 的 env）
 *  4. 簽 session JWT 寫 storageState
 *
 * 不用 Playwright 的 webServer 欄位（避開 webServer 與 globalSetup 並行造成的 deadlock）。
 */
import { execSync, spawn, type ChildProcess } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';

declare global {
  // eslint-disable-next-line no-var
  var __e2eContainer: StartedPostgreSqlContainer | undefined;
  // eslint-disable-next-line no-var
  var __e2eDevServer: ChildProcess | undefined;
}

export const E2E_USER = {
  id: 'e2e_user',
  email: 'e2e@test.local',
  name: 'E2E 測試用戶',
};

/** Drive 授權已失效的使用者（drive-reconnect.spec.ts） */
export const DRIVE_PAUSED_USER = {
  id: 'e2e_drive_paused',
  email: 'drive-paused@test.local',
  name: 'Drive 斷線用戶',
  driveSyncEnabled: true,
  driveAuthInvalid: true,
};

/** 自己一份資料的使用者：有一批待確認草稿、Drive 已連結（draft-inbox、new-po-draft、supplier-combobox、po-form-errors） */
export const INBOX_USER = {
  id: 'e2e_inbox',
  email: 'inbox@test.local',
  name: '待確認用戶',
  driveSyncEnabled: true,
};
/** 批次確認一次最多送 50 張，要超過才測得到分兩批 */
const INBOX_DRAFTS = 56;

const STORAGE_STATE_PATH = 'tests/e2e/.auth/user.json';
const DRIVE_PAUSED_STATE_PATH = 'tests/e2e/.auth/drive-paused.json';
const INBOX_STATE_PATH = 'tests/e2e/.auth/inbox.json';
const COOKIE_NAME = 'authjs.session-token';
const AUTH_SECRET = 'e2e-test-secret-min-16-chars-long-2026';
// E2E_PORT: Windows (Hyper-V) may reserve 3010; CI keeps the default.
const PORT = Number(process.env.E2E_PORT ?? 3010);
const BASE_URL = `http://localhost:${PORT}`;
// 對正式建置版跑（先 npm run build）：不用現場編譯，電腦忙時才不會到處逾時，也更接近正式機
const PROD = process.env.E2E_PROD === '1';

async function waitForUrl(url: string, timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // not yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`[e2e] ${url} 在 ${timeoutMs / 1000} 秒內沒回應`);
}

async function killPortIfHeld(port: number) {
  const { execSync: exec } = await import('child_process');
  const isWin = process.platform === 'win32';
  const findCmd = isWin
    ? `netstat -ano | findstr :${port} | findstr LISTENING`
    : `lsof -tiTCP:${port} -sTCP:LISTEN || true`;
  let pids: string[] = [];
  try {
    const out = exec(findCmd, { encoding: 'utf-8', shell: isWin ? undefined : '/bin/sh' }).trim();
    if (!out) return;
    if (isWin) {
      pids = out
        .split('\n')
        .map((l) => l.match(/\s+(\d+)\s*$/)?.[1])
        .filter((p): p is string => !!p);
    } else {
      pids = out.split('\n').filter(Boolean);
    }
  } catch {
    return; // 沒人佔用 / 工具不存在
  }
  const uniq = [...new Set(pids)];
  for (const pid of uniq) {
    console.log(`[e2e] 殺掉 stale port ${port} PID ${pid}`);
    try {
      exec(isWin ? `taskkill /PID ${pid} /F` : `kill -9 ${pid}`, { encoding: 'utf-8' });
    } catch {
      // ignore
    }
  }
}

export default async function globalSetup() {
  console.log('[e2e] 啟 Postgres testcontainer...');
  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('erp_e2e')
    .withUsername('erp')
    .withPassword('erp_e2e_password')
    .start();
  globalThis.__e2eContainer = container;

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: container.getConnectionUri(),
    AUTH_SECRET,
    AUTH_URL: BASE_URL,
    GOOGLE_CLIENT_ID: 'e2e-google-client-id',
    GOOGLE_CLIENT_SECRET: 'e2e-google-client-secret',
    MINIO_ENDPOINT: 'http://localhost:9000',
    MINIO_ACCESS_KEY: 'minioadmin',
    MINIO_SECRET_KEY: 'minioadmin12345',
    MINIO_BUCKET: 'receipts',
    // 只用來顯示 Drive 相關畫面；沒有排程會呼叫，也不會連到 Google
    DRIVE_SYNC_ENABLED: 'true',
    GEMINI_API_KEY: 'e2e-dummy-gemini-key-not-real',
    CRON_SECRET: 'e2e-dummy-cron-secret-not-real',
    E2E_TEST_AUTH: '1',
    E2E_TEST_AUTH_TOKEN: 'e2e-fallback-token',
    NODE_ENV: PROD ? 'production' : 'development',
  };

  console.log('[e2e] migrate deploy...');
  execSync('npx prisma migrate deploy', { env, stdio: 'inherit' });

  console.log('[e2e] seed user...');
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  for (const user of [E2E_USER, DRIVE_PAUSED_USER, INBOX_USER]) {
    await prisma.user.upsert({ where: { email: user.email }, update: {}, create: user });
  }
  // 一張一直在「辨識中」的照片：收件匣會每 5 秒自動更新
  await prisma.driveFile.create({
    data: {
      id: 'e2e_processing', userId: DRIVE_PAUSED_USER.id, status: 'processing',
      fileName: 'receipt.jpg', mimeType: 'image/jpeg', driveModifiedTime: new Date('2026-12-01'),
    },
  });
  const supplier = await prisma.supplier.create({ data: { userId: INBOX_USER.id, name: '收件匣菜行' } });
  const ids = Array.from({ length: INBOX_DRAFTS }, (_, i) => `e2e_draft_${i}`);
  await prisma.purchaseOrder.createMany({
    data: ids.map((id, i) => ({
      id,
      userId: INBOX_USER.id,
      supplierId: supplier.id,
      orderNumber: `P-20261201-${String(i).padStart(3, '0')}`,
      orderDate: new Date('2026-12-01'),
      dueDate: new Date('2026-12-01'),
      status: 'PENDING_REVIEW' as const,
      sourceType: 'OCR' as const,
      confidenceLevel: 'high',
      subtotal: 100,
      total: 100,
      taxRate: 0,
    })),
  });
  await prisma.purchaseItem.createMany({
    data: ids.map((id, i) => ({ purchaseOrderId: id, itemName: `草稿品項 ${i}`, unit: '式', quantity: 1, unitPrice: 100, amount: 100 })),
  });
  await prisma.$disconnect();

  await killPortIfHeld(PORT);

  const command = PROD ? 'start' : 'dev';
  console.log(`[e2e] 啟 next ${command}（port ${PORT}）...`);
  const verbose = process.env.E2E_DEV_VERBOSE === '1';
  const dev = spawn('npx', ['next', command, '-p', String(PORT)], {
    env,
    stdio: verbose ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    shell: true,
  });
  globalThis.__e2eDevServer = dev;
  if (!verbose) {
    dev.stderr?.on('data', (d: Buffer) => process.stderr.write(`[dev] ${d}`));
  }

  console.log('[e2e] 等 dev server 就緒...');
  await waitForUrl(`${BASE_URL}/api/health`, 180_000);
  console.log('[e2e] dev server up');

  console.log('[e2e] 簽 session JWT 並寫 storageState...');
  const { encode } = await import('next-auth/jwt');
  const storageStateOf = async (user: { id: string; name: string; email: string }) => ({
    cookies: [
      {
        name: COOKIE_NAME,
        value: await encode({
          token: { sub: user.id, name: user.name, email: user.email },
          secret: AUTH_SECRET,
          salt: COOKIE_NAME,
          maxAge: 60 * 60 * 24,
        }),
        domain: 'localhost',
        path: '/',
        expires: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
        httpOnly: true,
        secure: false,
        sameSite: 'Lax' as const,
      },
    ],
    origins: [],
  });

  mkdirSync(dirname(STORAGE_STATE_PATH), { recursive: true });
  writeFileSync(STORAGE_STATE_PATH, JSON.stringify(await storageStateOf(E2E_USER), null, 2));
  writeFileSync(DRIVE_PAUSED_STATE_PATH, JSON.stringify(await storageStateOf(DRIVE_PAUSED_USER), null, 2));
  writeFileSync(INBOX_STATE_PATH, JSON.stringify(await storageStateOf(INBOX_USER), null, 2));
  console.log('[e2e] storage state ready →', STORAGE_STATE_PATH);
}
