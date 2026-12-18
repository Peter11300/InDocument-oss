/**
 * Edge middleware — 用 auth.config.ts 的 authorized callback 做路徑保護。
 * 不能 import PrismaAdapter 相關模組（Edge Runtime 不支援 Prisma）。
 */

import NextAuth from 'next-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { authConfig } from '@/lib/auth.config';

export const { auth: middleware } = NextAuth(authConfig);

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

type AuthedRequest = NextRequest & { auth: { user?: unknown } | null };

export default middleware((req: AuthedRequest) => {
  // /api/* 未登入：直接回 401 JSON，不要 redirect 到 /login（破壞 fetch）
  // 注意：authConfig.authorized 已先擋下未登入，到這裡若 auth 仍為 null 才會進來
  const { pathname } = req.nextUrl;
  if (
    !req.auth &&
    pathname.startsWith('/api/') &&
    !pathname.startsWith('/api/auth') &&
    pathname !== '/api/health'
  ) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: '請先登入' } },
      { status: 401 },
    );
  }
  return undefined;
});
