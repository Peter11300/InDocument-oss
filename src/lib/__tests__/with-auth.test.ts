import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

// 必須在 import withAuth 前 mock
vi.mock('@/lib/require-user', () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireUser: vi.fn(),
  };
});

vi.mock('@/lib/scoped-prisma', () => ({
  createScopedPrisma: vi.fn((userId: string) => ({ _scopedFor: userId })),
}));

import { withAuth } from '../api/with-auth';
import { ApiError } from '../api/response';
import { requireUser, UnauthorizedError } from '@/lib/require-user';

const mockedRequireUser = vi.mocked(requireUser);

function makeReq(): NextRequest {
  return new NextRequest('http://localhost/api/test', {
    method: 'GET',
    headers: { 'content-type': 'application/json' },
  });
}

describe('withAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('登入 OK → handler 收到 user + scoped db', async () => {
    mockedRequireUser.mockResolvedValue({
      id: 'usr_1',
      name: 'Alice',
      email: 'a@x.com',
    } as any);

    const handler = vi.fn(async (_req, { user, db }) => {
      return NextResponse.json({ ok: true, data: { uid: user.id, db: (db as any)._scopedFor } });
    });
    const wrapped = withAuth(handler);

    const res = await wrapped(makeReq(), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.uid).toBe('usr_1');
    expect(body.data.db).toBe('usr_1');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('UnauthorizedError → 回 401 unauthorized', async () => {
    mockedRequireUser.mockRejectedValue(new UnauthorizedError('no auth'));
    const wrapped = withAuth(vi.fn() as any);

    const res = await wrapped(makeReq(), { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('JSON 超過 2MB 就擋下，不交給 handler（解開後會膨脹數百倍）；上傳照片的路由不受限', async () => {
    mockedRequireUser.mockResolvedValue({ id: 'u', name: 'a', email: 'e' } as any);
    const post = (size: number) =>
      new NextRequest('http://localhost/api/test', { method: 'POST', body: 'x'.repeat(size) });
    const handler = vi.fn(async (req: NextRequest) => NextResponse.json({ size: (await req.text()).length }));
    const ctx = { params: Promise.resolve({}) };
    const MAX = 2 * 1024 * 1024;

    expect(await (await withAuth(handler)(post(MAX), ctx)).json()).toEqual({ size: MAX });
    const tooLarge = await withAuth(handler)(post(MAX + 1), ctx);
    expect([tooLarge.status, (await tooLarge.json()).error.code]).toEqual([413, 'BODY_TOO_LARGE']);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await (await withAuth(handler, { upload: true })(post(MAX + 1), ctx)).json()).toEqual({ size: MAX + 1 });
  });

  it('handler 丟 ZodError → 400 VALIDATION_ERROR', async () => {
    mockedRequireUser.mockResolvedValue({ id: 'u', name: 'a', email: 'e' } as any);
    const wrapped = withAuth(async () => {
      z.object({ x: z.string() }).parse({ x: 1 });
      throw new Error('unreachable');
    });

    const res = await wrapped(makeReq(), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('handler 丟 ApiError → 攜帶 code/status/details', async () => {
    mockedRequireUser.mockResolvedValue({ id: 'u', name: 'a', email: 'e' } as any);
    const wrapped = withAuth(async () => {
      throw new ApiError('OVERPAY', '超額', 400, { foo: 'bar' });
    });

    const res = await wrapped(makeReq(), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('OVERPAY');
    expect(body.error.message).toBe('超額');
    expect(body.error.details).toEqual({ foo: 'bar' });
  });

  it('handler 丟未預期 error → 500 INTERNAL_ERROR', async () => {
    mockedRequireUser.mockResolvedValue({ id: 'u', name: 'a', email: 'e' } as any);
    const wrapped = withAuth(async () => {
      throw new Error('boom');
    });

    const res = await wrapped(makeReq(), { params: Promise.resolve({}) });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe('INTERNAL_ERROR');
  });

  it('params 解析後傳給 handler', async () => {
    mockedRequireUser.mockResolvedValue({ id: 'u', name: 'a', email: 'e' } as any);
    const handler = vi.fn(async (_req, ctx: any) => {
      return NextResponse.json({ id: ctx.params.id });
    });
    const wrapped = withAuth<{ id: string }>(handler);

    const res = await wrapped(makeReq(), { params: Promise.resolve({ id: 'abc' }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe('abc');
  });
});
