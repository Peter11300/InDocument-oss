/**
 * AuditLog helper.
 *
 * audit_logs 表在 DB 層有 trigger 強制 immutable，UPDATE / DELETE 會被拒絕。
 */

import type { Prisma, PrismaClient, AuditAction } from '@prisma/client';

export type AuditEntityType = 'Payment' | 'PurchaseOrder' | 'Supplier' | 'User';

export type AuditInput = {
  userId: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  diff?: Prisma.InputJsonValue;
  metadata?: Prisma.InputJsonValue;
};

/**
 * 在現有 transaction 內寫入 audit log（也接受 PrismaClient）。
 */
export async function writeAuditLog(
  tx: Prisma.TransactionClient | PrismaClient,
  input: AuditInput,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      userId: input.userId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      diff: input.diff,
      metadata: input.metadata,
    },
  });
}

/** 一次寫多筆（批次操作用），一句 INSERT。 */
export async function writeAuditLogs(
  tx: Prisma.TransactionClient | PrismaClient,
  inputs: AuditInput[],
): Promise<void> {
  if (inputs.length === 0) return;
  await tx.auditLog.createMany({
    data: inputs.map(({ userId, action, entityType, entityId, diff, metadata }) => ({
      userId,
      action,
      entityType,
      entityId,
      diff,
      metadata,
    })),
  });
}
