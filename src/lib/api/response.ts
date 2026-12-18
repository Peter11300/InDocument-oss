/**
 * 統一 API 回應格式。
 * 成功：{ ok: true, data }
 * 失敗：{ ok: false, error: { code, message, details? } }
 */

import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = {
  ok: false;
  error: { code: string; message: string; details?: unknown };
};
export type ApiResponse<T> = ApiOk<T> | ApiErr;

// 在 transaction 內也可丟出，由 withAuth 攔截並轉成標準回應
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = 400,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiOk<T>> {
  return NextResponse.json({ ok: true, data }, init);
}

export function err(
  code: string,
  message: string,
  status = 400,
  details?: unknown,
): NextResponse<ApiErr> {
  return NextResponse.json(
    { ok: false, error: { code, message, details } },
    { status },
  );
}

export function fromZod(e: ZodError): NextResponse<ApiErr> {
  return err('VALIDATION_ERROR', '輸入資料驗證失敗', 400, e.flatten());
}

export function notFound(message = '找不到資源'): NextResponse<ApiErr> {
  return err('NOT_FOUND', message, 404);
}

export function unauthorized(): NextResponse<ApiErr> {
  return err('UNAUTHORIZED', '請先登入', 401);
}

export function serverError(e: unknown): NextResponse<ApiErr> {
  console.error('[serverError]', e);
  // production 不外洩 Prisma SQL/欄位細節給瀏覽器；只在 server log 留原始錯誤
  const message =
    process.env.NODE_ENV === 'production'
      ? '伺服器錯誤'
      : e instanceof Error
        ? e.message
        : '伺服器錯誤';
  return err('INTERNAL_ERROR', message, 500);
}
