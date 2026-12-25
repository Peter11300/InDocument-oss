import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { env } from '@/lib/env';

/** 驗 X-Cron-Secret。常數時間比對，避免從回應時間猜出 secret；沒設定 CRON_SECRET 一律拒絕 */
export function isCronRequest(req: NextRequest): boolean {
  const given = req.headers.get('x-cron-secret');
  if (!given || !env.CRON_SECRET) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(env.CRON_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}
