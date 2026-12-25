/**
 * POST /api/drive/disconnect
 *
 * 停用 user 的 Drive 自動同步。**保留** folder + 既有 DRAFT PO，user 可繼續 review。
 * 想完全清除：未來加 /api/drive/purge 或文件 Runbook 引導使用者手動刪除。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';

export const POST = withAuth(async (_req, { user }) => {
  await unsafePrisma.user.update({
    where: { id: user.id },
    data: { driveSyncEnabled: false },
  });
  return ok({ disconnected: true });
});
