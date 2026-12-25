import type { Supplier } from '@prisma/client';
import { withAuth } from '@/lib/api/with-auth';
import { ok, err, notFound } from '@/lib/api/response';
import { createSupplierSchema } from '@/lib/schemas/supplier';
import { writeAuditLog } from '@/lib/audit-log';
import { unsafePrisma } from '@/lib/scoped-prisma';

export const GET = withAuth<{ id: string }>(async (_req, { db, params }) => {
  const supplier = await db.supplier.findFirst({ where: { id: params.id } });
  if (!supplier) return notFound('找不到供應商');
  return ok(supplier);
});

export const PATCH = withAuth<{ id: string }>(async (req, { db, params, user }) => {
  const body = await req.json();
  const input = createSupplierSchema.partial().parse(body);

  const existing = await db.supplier.findFirst({ where: { id: params.id } });
  if (!existing) return notFound('找不到供應商');

  const updated = await db.supplier.update({
    where: { id: params.id },
    data: input,
  });

  try {
    await writeAuditLog(unsafePrisma, {
      userId: user.id,
      action: 'SUPPLIER_UPDATED',
      entityType: 'Supplier',
      entityId: updated.id,
      diff: updateDiff(existing, updated),
      metadata: extractRequestMetadata(req),
    });
  } catch {
    // ignore
  }

  return ok(updated);
});

export const DELETE = withAuth<{ id: string }>(async (req, { db, params, user }) => {
  const existing = await db.supplier.findFirst({ where: { id: params.id } });
  if (!existing) return notFound('找不到供應商');

  const usedCount = await db.purchaseOrder.count({
    where: { supplierId: params.id },
  });
  if (usedCount > 0) {
    return err(
      'IN_USE',
      `無法刪除：仍有 ${usedCount} 張進貨單使用此供應商`,
      400,
    );
  }

  await db.supplier.delete({ where: { id: params.id } });

  try {
    await writeAuditLog(unsafePrisma, {
      userId: user.id,
      action: 'SUPPLIER_DELETED',
      entityType: 'Supplier',
      entityId: params.id,
      diff: { before: pickAuditableFields(existing) },
      metadata: extractRequestMetadata(req),
    });
  } catch {
    // ignore
  }

  return ok({ id: params.id, deleted: true });
});

function updateDiff(existing: Supplier, updated: Supplier) {
  const before = pickAuditableFields(existing);
  const after = pickAuditableFields(updated);
  // 遮住之後兩邊一樣，不代表沒改
  if (existing.bankAccountNumber !== updated.bankAccountNumber && before.bankAccountNumber === after.bankAccountNumber) {
    after.bankAccountNumber += '（號碼有改）';
  }
  return { before, after };
}

/** 操作紀錄刪不掉，匯款帳號只留末 4 碼；太短的留末 4 碼等於整串都留，只寫有填 */
function maskAccount(account: string | null): string | null {
  if (!account) return null;
  return account.length > 8 ? `…${account.slice(-4)}` : '已填';
}

function pickAuditableFields(s: Supplier) {
  return {
    name: s.name,
    contactName: s.contactName,
    phone: s.phone,
    taxId: s.taxId,
    paymentTermType: s.paymentTermType,
    paymentTermDays: s.paymentTermDays,
    notes: s.notes,
    address: s.address,
    email: s.email,
    mobile: s.mobile,
    lineId: s.lineId,
    category: s.category,
    bankName: s.bankName,
    bankAccountNumber: maskAccount(s.bankAccountNumber),
    bankAccountName: s.bankAccountName,
  };
}

function extractRequestMetadata(req: Request) {
  const ua = req.headers.get('user-agent') ?? '';
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    '';
  return { ip, userAgent: ua } as const;
}
