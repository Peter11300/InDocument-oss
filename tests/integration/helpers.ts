/**
 * 整合測試共用 helpers：factories + route 呼叫工具。
 *
 * ⚠️ vi.mock 必須放在每個 test file 的最頂層才會 hoist，所以放這裡無效。
 * 改用 globalThis.__testUser 共享狀態，由 setupFiles 中的 vi.mock 讀取。
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import type { PaymentTermType, PurchaseOrderStatus } from '@prisma/client';

// 共享 testUser 狀態，setup.ts 內的 vi.mock 會讀這個
declare global {
  // eslint-disable-next-line no-var
  var __testUser: { id: string; name: string; email: string } | null;
}

export function setTestUser(u: {
  id: string;
  name?: string | null;
  email?: string | null;
}) {
  globalThis.__testUser = {
    id: u.id,
    name: u.name ?? 'Test User',
    email: u.email ?? `${u.id}@test.local`,
  };
}

// ============================================================
// Factory: createUser
// ============================================================
let userSeq = 0;
export async function createUser(
  override: { name?: string; email?: string } = {},
) {
  userSeq++;
  const id = `usr_test_${Date.now()}_${userSeq}`;
  const user = await prisma.user.create({
    data: {
      id,
      name: override.name ?? `Test User ${userSeq}`,
      email: override.email ?? `test${userSeq}@example.com`,
    },
  });
  setTestUser(user);
  return user;
}

// ============================================================
// Factory: createSupplier
// ============================================================
export async function createSupplier(
  userId: string,
  override: {
    name?: string;
    paymentTermType?: PaymentTermType;
    paymentTermDays?: number;
    taxId?: string;
  } = {},
) {
  return prisma.supplier.create({
    data: {
      userId,
      name: override.name ?? `Supplier ${Date.now()}`,
      paymentTermType: override.paymentTermType ?? 'CASH',
      paymentTermDays: override.paymentTermDays ?? 0,
      taxId: override.taxId,
    },
  });
}

// ============================================================
// Factory: createPurchaseOrder
// ============================================================
export async function createPurchaseOrder(
  userId: string,
  supplierId: string,
  override: {
    total?: string;
    paidAmount?: string;
    status?: PurchaseOrderStatus;
    dueDate?: Date;
    orderDate?: Date;
    paymentTermType?: PaymentTermType | null;
    paymentTermDays?: number | null;
    voidedAt?: Date | null;
    items?: Array<{ itemName: string; unit?: string; quantity?: string; unitPrice?: string }>;
  } = {},
) {
  const orderDate = override.orderDate ?? new Date();
  const dueDate = override.dueDate ?? orderDate;
  const total = override.total ?? '1000.00';
  const items =
    override.items ?? [
      { itemName: '預設品項', unit: '式', quantity: '1', unitPrice: total },
    ];

  return prisma.purchaseOrder.create({
    data: {
      userId,
      supplierId,
      orderNumber: `P-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderDate,
      dueDate,
      status: override.status ?? 'CONFIRMED',
      sourceType: 'MANUAL',
      subtotal: total,
      taxAmount: '0',
      total,
      paidAmount: override.paidAmount ?? '0',
      taxRate: '0.05',
      taxIncluded: false,
      paymentTermType: override.paymentTermType,
      paymentTermDays: override.paymentTermDays,
      voidedAt: override.voidedAt,
      items: {
        create: items.map((it, i) => ({
          itemName: it.itemName,
          unit: it.unit ?? '式',
          quantity: it.quantity ?? '1',
          unitPrice: it.unitPrice ?? '1000',
          amount: String(
            Number(it.quantity ?? '1') * Number(it.unitPrice ?? '1000'),
          ),
          itemCode: `IT-${i + 1}`,
        })),
      },
    },
  });
}

// ============================================================
// Helper: 呼叫 route handler
// ============================================================
export function makeReq(
  method: string,
  pathOrUrl: string,
  body?: unknown,
): NextRequest {
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `http://localhost:3010${pathOrUrl}`;
  const init: { method: string; headers: Record<string, string>; body?: string } = {
    method,
    headers: { 'content-type': 'application/json' },
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new NextRequest(url, init);
}

export async function callRoute<
  TParams extends Record<string, string> = Record<string, never>,
>(
  handler: (
    req: NextRequest,
    ctx: { params: Promise<TParams> },
  ) => Promise<NextResponse>,
  req: NextRequest,
  params: TParams = {} as TParams,
): Promise<{ status: number; body: any }> {
  const res = await handler(req, { params: Promise.resolve(params) });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, body };
}

export async function call<
  TParams extends Record<string, string> = Record<string, never>,
>(
  handler: (
    req: NextRequest,
    ctx: { params: Promise<TParams> },
  ) => Promise<NextResponse>,
  options: {
    method: string;
    path?: string;
    body?: unknown;
    params?: TParams;
  },
) {
  return callRoute(
    handler,
    makeReq(options.method, options.path ?? '/api/_test', options.body),
    options.params ?? ({} as TParams),
  );
}
