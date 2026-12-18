import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/response';
import { createSupplierSchema } from '@/lib/schemas/supplier';
import { writeAuditLog } from '@/lib/audit-log';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const GET = withAuth(async (_req, { db }) => {
  const suppliers = await db.supplier.findMany({
    orderBy: { name: 'asc' },
  });
  return ok(suppliers);
});

export const POST = withAuth(async (req, { db, user }) => {
  const rl = checkRateLimit(`supplier-create:${user.id}`, { limit: 60, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '新增供應商過於頻繁，請稍候再試');
  }
  const body = await req.json();
  const input = createSupplierSchema.parse(body);
  const supplier = await db.supplier.create({
    data: { ...input, userId: user.id },
  });
  // 不放在 db transaction 內：Supplier 建立失敗的話也不需要 audit 紀錄；
  // audit 寫入失敗則不應影響使用者已成功的 create。
  try {
    await writeAuditLog(unsafePrisma, {
      userId: user.id,
      action: 'SUPPLIER_CREATED',
      entityType: 'Supplier',
      entityId: supplier.id,
      diff: { after: { name: supplier.name } },
      metadata: extractRequestMetadata(req),
    });
  } catch {
    // ignore — audit 是觀察性，不阻擋業務流程
  }
  return ok(supplier, { status: 201 });
});

function extractRequestMetadata(req: Request) {
  const ua = req.headers.get('user-agent') ?? '';
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    '';
  return { ip, userAgent: ua } as const;
}
