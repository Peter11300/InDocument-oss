/**
 * E2E 測試專用登入端點。
 *
 * ⚠️ 安全：
 *  - 只在 E2E_TEST_AUTH=1 時啟用
 *  - production NODE_ENV 一律 404
 *  - 即使啟用，沒帶 token 也 404
 *
 * 用法（Playwright）：
 *   POST /api/_test/login?token=<E2E_TEST_AUTH_TOKEN>
 *   body: { userId: 'usr_xxx', email: 'test@x.com' }
 *  → set-cookie: authjs.session-token=<JWT>
 */
import { NextRequest, NextResponse } from 'next/server';
import { encode } from 'next-auth/jwt';
import { z } from 'zod';

const bodySchema = z.object({
  userId: z.string().min(1),
  name: z.string().optional(),
  email: z.string().email().optional(),
});

const COOKIE_NAME = 'authjs.session-token';

export async function POST(req: NextRequest) {
  // 三重防線
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  if (process.env.E2E_TEST_AUTH !== '1') {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  const expectedToken = process.env.E2E_TEST_AUTH_TOKEN;
  const providedToken = req.nextUrl.searchParams.get('token');
  if (!expectedToken || providedToken !== expectedToken) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }

  const body = await req.json();
  const input = bodySchema.parse(body);

  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'AUTH_SECRET not set' }, { status: 500 });
  }

  // NextAuth v5 JWT：以 sub 為 user id（callback 會 mirror 到 session.user.id）
  const token = await encode({
    token: {
      sub: input.userId,
      name: input.name ?? 'E2E User',
      email: input.email ?? `${input.userId}@e2e.local`,
    },
    secret,
    salt: COOKIE_NAME,
    maxAge: 60 * 60 * 24, // 1 day
  });

  const res = NextResponse.json({ ok: true, userId: input.userId });
  res.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24,
  });
  return res;
}
