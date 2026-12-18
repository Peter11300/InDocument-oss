/**
 * 輕量級記憶體內 Rate Limiter（固定視窗 + 上界回收，防記憶體洩漏）。
 *
 * 適用單實例部署（Docker Compose）；未來橫向擴展至多台 app 實例時，
 * 可將底層儲存替換為 Redis INCR + EXPIRE 而不需改動呼叫端。
 */

import { NextResponse } from 'next/server';

export interface RateLimitConfig {
  /** 視窗內允許的最大請求次數 */
  limit: number;
  /** 視窗長度（毫秒） */
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 10_000;

declare global {
  // eslint-disable-next-line no-var
  var __indocRateLimitBuckets: Map<string, Bucket> | undefined;
}

function getBuckets(): Map<string, Bucket> {
  if (!globalThis.__indocRateLimitBuckets) {
    globalThis.__indocRateLimitBuckets = new Map();
  }
  return globalThis.__indocRateLimitBuckets;
}

export function checkRateLimit(
  key: string,
  config: RateLimitConfig,
  now: number = Date.now(),
): RateLimitResult {
  const buckets = getBuckets();
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    // 超過上限時先清過期項目，仍滿則淘汰最舊項目
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) {
        if (b.resetAt <= now) buckets.delete(k);
      }
      if (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
    }

    const resetAt = now + config.windowMs;
    buckets.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      remaining: Math.max(0, config.limit - 1),
      resetAt,
      retryAfterSec: 0,
    };
  }

  if (existing.count >= config.limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: existing.resetAt,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, config.limit - existing.count),
    resetAt: existing.resetAt,
    retryAfterSec: 0,
  };
}

/** 回傳標準 429 JSON 回應（含 Retry-After header） */
export function rateLimitResponse(
  result: RateLimitResult,
  message = '操作過於頻繁，請稍後再試',
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message,
        details: { retryAfterSec: result.retryAfterSec },
      },
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(result.retryAfterSec),
      },
    },
  );
}

/** 測試用：清空 rate limit 狀態 */
export function _clearRateLimitForTesting(): void {
  globalThis.__indocRateLimitBuckets?.clear();
}
