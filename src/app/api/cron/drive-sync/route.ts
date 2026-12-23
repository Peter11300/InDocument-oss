/**
 * POST /api/cron/drive-sync
 *
 * Cron container 每 5 min 觸發此路由（X-Cron-Secret header 認證）。
 * 不走 withAuth — 沒有 user session。
 *
 * 流程：
 *   1. 驗 X-Cron-Secret header
 *   2. 同步鎖防重疊（上輪沒完就 skip 本輪；per-user 與 sync-now 互斥）
 *   3. 查所有 driveSyncEnabled=true && driveAuthInvalid=false 的 user
 *   4. p-limit(5) 並行處理每 user
 *   5. 回 { users, processed, failed, skipped, authInvalid, errors, durationMs }；出錯的帳號寫進 log
 */

import { NextRequest, NextResponse } from 'next/server';
import pLimit from 'p-limit';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { env } from '@/lib/env';
import { syncUserDrive } from '@/lib/drive/sync';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import {
  tryAcquireCronLock,
  releaseCronLock,
  tryAcquireUserSyncLock,
  releaseUserSyncLock,
} from '@/lib/drive/sync-lock';

const USER_CONCURRENCY = 3;

export async function POST(req: NextRequest): Promise<NextResponse> {
  // 1. 驗 secret
  const secret = req.headers.get('x-cron-secret');
  if (!env.CRON_SECRET || secret !== env.CRON_SECRET) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  if (!env.DRIVE_SYNC_ENABLED) {
    return NextResponse.json(
      { error: 'DRIVE_SYNC_DISABLED' },
      { status: 503 },
    );
  }

  // 2. 全平台防重疊鎖（避免上輪沒跑完就觸發下一輪，亦不佔用 Prisma pooled connection）
  if (!tryAcquireCronLock()) {
    return NextResponse.json(
      { skipped: true, reason: 'previous-run-still-active' },
      { status: 200 },
    );
  }

  const t0 = Date.now();
  try {
    // 3. 查啟用同步的 users（最久未同步者優先，避免大批使用者下尾端飢餓）
    const users = await unsafePrisma.user.findMany({
      where: { driveSyncEnabled: true, driveAuthInvalid: false },
      orderBy: [{ driveLastSyncAt: { sort: 'asc', nulls: 'first' } }],
      select: { id: true },
    });

    // 4. p-limit 並行 + per-user 鎖（任一使用者觸發全站熔斷即立刻停止後續使用者）
    const limit = pLimit(USER_CONCURRENCY);
    let globalBudgetExhausted = false;
    let errors = 0;
    const settled = await Promise.allSettled(
      users.map((u) =>
        limit(async () => {
          if (globalBudgetExhausted) {
            return { userId: u.id, processed: 0, failed: 0, skipped: 0, durationMs: 0 };
          }
          const userLock = tryAcquireUserSyncLock(u.id);
          if (!userLock.ok) {
            return {
              userId: u.id,
              processed: 0,
              failed: 0,
              skipped: 0,
              durationMs: 0,
            };
          }
          try {
            return await syncUserDrive(u.id);
          } catch (err) {
            if (err instanceof GeminiBudgetExceededError && err.isGlobal) {
              globalBudgetExhausted = true;
            } else {
              // 不記的話，單一帳號一直失敗從外面完全看不出來
              console.error('[drive-sync] 同步失敗', u.id, (err as Error).message);
              errors += 1;
            }
            return { userId: u.id, processed: 0, failed: 0, skipped: 0, durationMs: 0 };
          } finally {
            releaseUserSyncLock(u.id);
          }
        }),
      ),
    );

    // 5. 統計
    let processed = 0;
    let failed = 0;
    let skipped = 0;
    let authInvalid = 0;
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) {
        if (s.value.driveAuthInvalid) authInvalid += 1;
        processed += s.value.processed ?? 0;
        failed += s.value.failed ?? 0;
        skipped += s.value.skipped ?? 0;
      }
    }

    return NextResponse.json({
      ok: true,
      users: users.length,
      processed,
      failed,
      skipped,
      authInvalid,
      errors,
      globalBudgetExhausted,
      durationMs: Date.now() - t0,
    });
  } finally {
    releaseCronLock();
  }
}
