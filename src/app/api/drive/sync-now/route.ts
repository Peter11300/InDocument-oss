/**
 * POST /api/drive/sync-now
 *
 * 使用者手動觸發 Drive 同步，不等 5 min cron — 滿足「剛拍完想看」的即時感。
 *
 * 安全 / 防爆：
 *   - per-user 同步鎖防同 user 連點與 cron 撞車（背景跑完才解鎖）
 *   - 30 秒內第二次點 → 回 429
 *   - 處理時間上限 25s（避免 HTTP 卡太久）；超過時提早回應，背景繼續跑完後解鎖
 *   - DRIVE_SYNC_ENABLED=false → 503
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { syncUserDrive } from '@/lib/drive/sync';
import { env } from '@/lib/env';
import {
  DriveAuthInvalidError,
  DriveNotConnectedError,
} from '@/lib/drive/oauth-client';
import {
  tryAcquireUserSyncLock,
  releaseUserSyncLock,
} from '@/lib/drive/sync-lock';

const TIMEOUT_MS = 25_000;

export const POST = withAuth(async (_req, { user }) => {
  if (!env.DRIVE_SYNC_ENABLED) {
    return err('DRIVE_SYNC_DISABLED', '功能尚未啟用', 503);
  }

  // 檢查 user 是否已連結 Drive
  const u = await unsafePrisma.user.findUnique({
    where: { id: user.id },
    select: { driveSyncEnabled: true, driveAuthInvalid: true },
  });
  if (!u?.driveSyncEnabled) {
    return err('DRIVE_NOT_CONNECTED', '請先到 /settings/drive 連結 Google Drive', 403);
  }
  if (u.driveAuthInvalid) {
    return err('DRIVE_AUTH_INVALID', '授權失效，請重新連結', 403);
  }

  // per-user 鎖 + 30 秒冷卻（與 cron 共用同一鎖表，且不會發生 Prisma pool advisory lock 洩漏）
  const lock = tryAcquireUserSyncLock(user.id, { enforceManualCooldown: true });
  if (!lock.ok) {
    const msg =
      lock.reason === 'cooldown'
        ? '同步過於頻繁，請 30 秒後再試'
        : '上次同步尚未結束，稍後再試';
    return err('SYNC_IN_PROGRESS', msg, 429);
  }

  // 確保不論 HTTP 是否提早 timeout，都要等 syncUserDrive 真正結束才釋放 user 鎖
  const syncPromise = syncUserDrive(user.id).finally(() => {
    releaseUserSyncLock(user.id);
  });

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      syncPromise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TIMEOUT_MS);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (!result) {
      // 避免未處理 rejection 影響 Node process
      syncPromise.catch(() => {});
      return ok({
        timeout: true,
        message: '處理時間較長，系統會在背景繼續，請稍候重新整理',
      });
    }

    if (result.driveAuthInvalid) {
      return err('DRIVE_AUTH_INVALID', '授權失效，請重新連結', 403);
    }

    return ok({
      processed: result.processed,
      failed: result.failed,
      skipped: result.skipped,
      durationMs: result.durationMs,
    });
  } catch (e) {
    if (e instanceof DriveAuthInvalidError) {
      return err('DRIVE_AUTH_INVALID', '授權失效，請重新連結', 403);
    }
    if (e instanceof DriveNotConnectedError) {
      return err('DRIVE_NOT_CONNECTED', '請先用 Google 登入', 403);
    }
    throw e;
  }
});
