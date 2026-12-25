/**
 * Edge middleware — 用 auth.config.ts 的 authorized callback 做路徑保護。
 * 不能 import PrismaAdapter 相關模組（Edge Runtime 不支援 Prisma）。
 *
 * 只管頁面：沒登入轉到 /login。/api/* 一律放行，由各路由的 withAuth 回 401 JSON
 * （守門測試 src/lib/__tests__/api-auth-guard.test.ts 逐支檢查）。
 * 只能留一個處理函式：Next.js 有具名的 middleware 就不會用 default export。
 */

import NextAuth from 'next-auth';
import { authConfig } from '@/lib/auth.config';

export const { auth: middleware } = NextAuth(authConfig);

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
