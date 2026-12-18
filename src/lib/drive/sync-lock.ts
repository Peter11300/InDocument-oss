/**
 * Drive 同步並發協調器（單實例安全）。
 *
 * 為什麼不直接對 Prisma connection pool 下 session-level `pg_try_advisory_lock`：
 *   Prisma 內部維護多條 PostgreSQL 連線，`pg_try_advisory_lock` 與後續的
 *   `pg_advisory_unlock` 若分派到不同連線，unlock 會回 false，造成鎖永久洩漏
 *   直到重啟容器。同時 cron 與手動 sync-now 必須針對同一 userId 互斥，
 *   且 sync-now HTTP 逾時提早回傳時，必須等背景同步真正結束才釋放該 user 鎖。
 *
 * 多實例水平擴展時，應改為 Redis / BullMQ 分散式佇列與鎖。
 */

const MANUAL_COOLDOWN_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var __indocDriveSyncState:
    | {
        cronActive: boolean;
        activeUsers: Set<string>;
        lastManualAt: Map<string, number>;
      }
    | undefined;
}

function getState() {
  if (!globalThis.__indocDriveSyncState) {
    globalThis.__indocDriveSyncState = {
      cronActive: false,
      activeUsers: new Set(),
      lastManualAt: new Map(),
    };
  }
  return globalThis.__indocDriveSyncState;
}

export function tryAcquireCronLock(): boolean {
  const s = getState();
  if (s.cronActive) return false;
  s.cronActive = true;
  return true;
}

export function releaseCronLock(): void {
  getState().cronActive = false;
}

export function tryAcquireUserSyncLock(
  userId: string,
  options?: { enforceManualCooldown?: boolean },
): { ok: true } | { ok: false; reason: 'in-progress' | 'cooldown' } {
  const s = getState();
  if (s.activeUsers.has(userId)) {
    return { ok: false, reason: 'in-progress' };
  }
  if (options?.enforceManualCooldown) {
    const now = Date.now();
    const last = s.lastManualAt.get(userId) ?? 0;
    if (now - last < MANUAL_COOLDOWN_MS) {
      return { ok: false, reason: 'cooldown' };
    }
    // 清理過期的 cooldown 記錄避免 map 無限增長
    if (s.lastManualAt.size > 1000) {
      for (const [uid, ts] of s.lastManualAt) {
        if (now - ts >= MANUAL_COOLDOWN_MS) s.lastManualAt.delete(uid);
      }
    }
    s.lastManualAt.set(userId, now);
  }
  s.activeUsers.add(userId);
  return { ok: true };
}

export function releaseUserSyncLock(userId: string): void {
  getState().activeUsers.delete(userId);
}
