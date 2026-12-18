/**
 * API route handler wrapper：自動處理 auth + 錯誤捕捉 + 統一回應格式。
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireUser, UnauthorizedError, type RequiredUser } from '@/lib/require-user';
import { createScopedPrisma, type ScopedPrisma } from '@/lib/scoped-prisma';
import { unauthorized, serverError, fromZod, err, ApiError } from './response';
import { ZodError } from 'zod';

export type AuthContext = {
  user: RequiredUser;
  db: ScopedPrisma;
};

export type AuthHandler<TParams = unknown> = (
  req: NextRequest,
  ctx: AuthContext & { params: TParams },
) => Promise<NextResponse> | NextResponse;

export function withAuth<TParams = unknown>(handler: AuthHandler<TParams>) {
  return async (
    req: NextRequest,
    routeCtx: { params: Promise<TParams> },
  ): Promise<NextResponse> => {
    try {
      const user = await requireUser();
      const db = createScopedPrisma(user.id);
      const params = await routeCtx.params;
      return await handler(req, { user, db, params });
    } catch (e) {
      if (e instanceof UnauthorizedError) return unauthorized();
      if (e instanceof ZodError) return fromZod(e);
      if (e instanceof ApiError) return err(e.code, e.message, e.status, e.details);
      return serverError(e);
    }
  };
}
