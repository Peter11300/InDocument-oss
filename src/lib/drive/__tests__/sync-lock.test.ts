import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  tryAcquireCronLock,
  releaseCronLock,
  tryAcquireUserSyncLock,
  releaseUserSyncLock,
} from '../sync-lock';

describe('drive sync-lock', () => {
  beforeEach(() => {
    releaseCronLock();
    globalThis.__indocDriveSyncState = undefined;
    vi.useRealTimers();
  });

  it('cron lock prevents overlapping runs and releases cleanly', () => {
    expect(tryAcquireCronLock()).toBe(true);
    expect(tryAcquireCronLock()).toBe(false);
    releaseCronLock();
    expect(tryAcquireCronLock()).toBe(true);
  });

  it('per-user lock prevents cron and sync-now overlap on same user', () => {
    expect(tryAcquireUserSyncLock('u1')).toEqual({ ok: true });
    expect(tryAcquireUserSyncLock('u1')).toEqual({ ok: false, reason: 'in-progress' });
    expect(tryAcquireUserSyncLock('u2')).toEqual({ ok: true });
    releaseUserSyncLock('u1');
    expect(tryAcquireUserSyncLock('u1')).toEqual({ ok: true });
  });

  it('manual sync enforces 30s cooldown per user', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'));

    expect(tryAcquireUserSyncLock('u1', { enforceManualCooldown: true })).toEqual({ ok: true });
    releaseUserSyncLock('u1');

    // Within 30s -> cooldown
    vi.advanceTimersByTime(10_000);
    expect(tryAcquireUserSyncLock('u1', { enforceManualCooldown: true })).toEqual({
      ok: false,
      reason: 'cooldown',
    });

    // After 30s -> allowed again
    vi.advanceTimersByTime(21_000);
    expect(tryAcquireUserSyncLock('u1', { enforceManualCooldown: true })).toEqual({ ok: true });
  });
});
