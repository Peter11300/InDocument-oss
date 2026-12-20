/**
 * API route handler wrapper：自動處理 auth + 錯誤捕捉 + 統一回應格式。
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireUser, UnauthorizedError, type RequiredUser } from '@/lib/require-user';
import { createScopedPrisma, type ScopedPrisma } from '@/lib/scoped-prisma';
import { unauthorized, serverError, fromZod, err, ApiError } from './response';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';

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
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return duplicate(e);
      return serverError(e);
    }
  };
}

/** 撞到唯一索引是使用者能處理的事（重複的發票號碼、名稱），不是伺服器錯誤 */
function duplicate(e: Prisma.PrismaClientKnownRequestError) {
  const target = String(e.meta?.target ?? '');
  if (target.includes('externalId') || target.includes('invoiceNumber')) {
    return err('DUPLICATE_INVOICE', '這個發票號碼已經建過進貨單', 409);
  }
  if (target.includes('taxId')) return err('DUPLICATE', '這個統一編號已經登記在其他供應商', 409);
  if (target.includes('name')) return err('DUPLICATE', '這個名稱已經存在', 409);
  return err('DUPLICATE', '資料與現有紀錄重複，請重新整理後再試', 409);
}
