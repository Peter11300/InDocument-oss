/**
 * API route 共用 helper：取得登入使用者，未登入回 401。
 *
 * 使用方式：
 *   const user = await requireUser();
 *   const db = createScopedPrisma(user.id);
 *   const orders = await db.purchaseOrder.findMany({ where: { status: 'CONFIRMED' } });
 */

import { auth } from './auth';

export class UnauthorizedError extends Error {
  status = 401;
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new UnauthorizedError();
  }
  return {
    id: session.user.id,
    email: session.user.email ?? null,
    name: session.user.name ?? null,
    image: session.user.image ?? null,
  };
}

export type RequiredUser = Awaited<ReturnType<typeof requireUser>>;
