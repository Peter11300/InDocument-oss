/**
 * E2E 測試專用 debug 端點：回傳當前 cookie 與 session 解析結果。
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  if (process.env.E2E_TEST_AUTH !== '1') {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }

  const cookieHeader = req.headers.get('cookie');
  let session: unknown = null;
  let authError: string | null = null;
  try {
    session = await auth();
  } catch (e) {
    authError = (e as Error).message;
  }

  return NextResponse.json({
    cookies: cookieHeader,
    sessionTokenPreview: cookieHeader?.match(/authjs\.session-token=([^;]+)/)?.[1]?.slice(0, 30),
    session,
    authError,
    authSecretLen: (process.env.AUTH_SECRET ?? '').length,
    nodeEnv: process.env.NODE_ENV,
  });
}
