import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { createScopedPrisma, unsafePrisma } from '@/lib/scoped-prisma';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, Thead, Tbody, Tr, Th, Td } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { TopBar } from '@/components/ui/topbar';
import { ConfirmDraftButton } from '@/components/po/confirm-draft-button';
import { AttachmentViewer } from '@/components/po/attachment-viewer';
import Decimal from 'decimal.js';
import { calculatePaymentStatus, type PaymentStatus } from '@/lib/payable';
import { formatDate, formatTWD, t } from '@/lib/i18n/zh-TW';
import { renderAuditDiff, actionLabel } from '@/lib/po/audit-renderer';

export const dynamic = 'force-dynamic';

const statusBadge: Record<string, { tone: 'warning' | 'success' | 'neutral' | 'info'; label: string }> = {
  DRAFT: { tone: 'warning', label: '草稿' },
  PENDING_REVIEW: { tone: 'info', label: '待確認' },
  CONFIRMED: { tone: 'success', label: '已確認' },
  CANCELLED: { tone: 'neutral', label: '已作廢' },
};

const paymentTone: Record<PaymentStatus, 'success' | 'info' | 'danger' | 'warning' | 'neutral'> = {
  PAID: 'success',
  PARTIAL: 'info',
  PARTIAL_OVERDUE: 'danger',
  OVERDUE: 'danger',
  UNPAID: 'neutral',
  VOIDED: 'neutral',
};

export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const db = createScopedPrisma(session.user.id);
  const po = await db.purchaseOrder.findFirst({
    where: { id },
    include: {
      supplier: true,
      items: true,
      payments: { orderBy: { paidAt: 'desc' } },
      attachments: {
        select: { id: true, fileName: true, mimeType: true, fileSize: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!po) notFound();

  const auditLogs = await db.auditLog.findMany({
    where: {
      OR: [
        { entityType: 'PurchaseOrder', entityId: id },
        { entityType: 'Payment', entityId: { in: po.payments.map((p) => p.id) } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const userIds = Array.from(new Set(auditLogs.map((a) => a.userId)));
  const users = userIds.length
    ? await unsafePrisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const paymentStatus = calculatePaymentStatus({
    voidedAt: po.voidedAt,
    paidAmount: po.paidAmount.toString(),
    total: po.total.toString(),
    dueDate: po.dueDate,
  });

  const canEdit = !po.voidedAt && po.status !== 'CANCELLED';
  // DRAFT (手動草稿) 與 PENDING_REVIEW (OCR 自動建立) 都允許全欄位編輯
  const isDraft = po.status === 'DRAFT' || po.status === 'PENDING_REVIEW';
  const status = statusBadge[po.status];

  return (
    <>
      <TopBar
        title={`進貨單 ${po.orderNumber ?? po.id.slice(0, 8)}`}
        sub={
          <span className="inline-flex items-center gap-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            <Badge tone={paymentTone[paymentStatus]}>{t.paymentStatus[paymentStatus]}</Badge>
            {po.externalId ? <span className="text-text-3">發票 {po.externalId}</span> : null}
          </span>
        }
        action={
          <div className="flex gap-2">
            {isDraft && <ConfirmDraftButton purchaseOrderId={id} />}
            {canEdit && (
              <Link href={`/purchase-orders/${id}/edit`}>
                <Button variant="secondary" size="sm">
                  <Icon name="edit" size="sm" />
                  編輯
                </Button>
              </Link>
            )}
            <Link href="/purchase-orders">
              <Button variant="ghost" size="sm">
                {t.actions.back}
              </Button>
            </Link>
          </div>
        }
      />
      <div className="px-4 py-5 sm:px-8 sm:py-7">
        <div className={`mx-auto flex flex-col gap-5 ${po.attachments.length > 0 ? 'max-w-[1600px]' : 'max-w-5xl'}`}>
          {isDraft && (
            <div className="rounded-md border-l-4 border-l-warning bg-warning-soft px-4 py-3 text-sm text-warning">
              <Icon name="edit" size="sm" className="inline-block align-text-bottom" /> 此單目前是<b>草稿</b>，<b>不會出現在應付帳款看板</b>。按右上「確認建立」可轉為正式進貨單；
              <b>付款狀態與此無關</b>，建立後仍可後續登記付款。
            </div>
          )}

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Info label="供應商" value={po.supplier.name} />
            <Info label="進貨日" value={formatDate(po.orderDate)} />
            <Info label="到期日" value={formatDate(po.dueDate)} />
            <Info label="付款狀態" value={t.paymentStatus[paymentStatus]} />
          </div>

          {/* 有附件時：桌面左右對照（左圖 sticky / 右明細與付款）；沒附件保持單欄。 */}
          <div
            className={
              po.attachments.length > 0
                ? 'grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
                : 'flex flex-col gap-5'
            }
          >
            {po.attachments.length > 0 && (
              <div className="lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
                <Card>
                  <CardHeader>
                    <CardTitle>
                      附件 {po.attachments.length > 1 ? `(${po.attachments.length})` : ''}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <AttachmentViewer attachments={po.attachments} />
                  </CardContent>
                </Card>
              </div>
            )}

            <div className="flex flex-col gap-5">
          <Card className="p-0">
            <CardHeader>
              <CardTitle>明細</CardTitle>
            </CardHeader>
            <CardContent className="p-0 pt-0">
              {/* 桌機版：表格 */}
              <div className="hidden md:block">
                <Table>
                  <Thead>
                    <Tr>
                      <Th className="pl-6">品號</Th>
                      <Th>品名</Th>
                      <Th>單位</Th>
                      <Th className="text-right">數量</Th>
                      <Th className="text-right">單價</Th>
                      <Th className="pr-6 text-right">小計</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {po.items.map((it) => (
                      <Tr key={it.id}>
                        <Td className="mono pl-6 text-sm text-text-3">{it.itemCode ?? '—'}</Td>
                        <Td className="font-medium">{it.itemName}</Td>
                        <Td className="text-text-2">{it.unit}</Td>
                        <Td className="num text-right">{it.quantity.toString()}</Td>
                        <Td className="num text-right">{formatTWD(it.unitPrice.toString())}</Td>
                        <Td className="num pr-6 text-right font-semibold">
                          {formatTWD(it.amount.toString())}
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </div>

              {/* 手機版：每項一張卡片 */}
              <ul className="divide-y divide-border md:hidden">
                {po.items.map((it) => (
                  <li key={it.id} className="px-4 py-3">
                    <div className="mb-1.5 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-text">{it.itemName}</div>
                        {it.itemCode && (
                          <div className="mono text-xs text-text-3">品號 {it.itemCode}</div>
                        )}
                      </div>
                      <div className="num shrink-0 text-base font-bold text-text">
                        {formatTWD(it.amount.toString())}
                      </div>
                    </div>
                    <div className="num text-xs text-text-3">
                      {it.quantity.toString()}
                      {it.unit && <span className="text-text-2"> {it.unit}</span>}
                      <span className="mx-1">×</span>
                      {formatTWD(it.unitPrice.toString())}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="space-y-1 bg-surface-2 px-4 py-4 text-right text-sm sm:px-6">
                <div className="text-text-2">
                  小計：
                  <span className="num ml-1.5 text-text">
                    {formatTWD(po.subtotal.toString())}
                  </span>
                </div>
                <div className="text-text-2">
                  稅額：
                  <span className="num ml-1.5 text-text">
                    {formatTWD(po.taxAmount.toString())}
                  </span>
                </div>
                <div className="text-base font-bold text-text">
                  合計：
                  <span className="num ml-1.5 text-brand-soft-text">
                    {formatTWD(po.total.toString())}
                  </span>
                </div>
                <div className="text-sm text-success">
                  已付：
                  <span className="num ml-1.5">{formatTWD(po.paidAmount.toString())}</span>
                </div>
                {(() => {
                  const remaining = new Decimal(po.total).minus(po.paidAmount);
                  if (remaining.lte(0)) return null;
                  return (
                    <div className="text-sm font-semibold text-danger">
                      未付餘額：
                      <span className="num ml-1.5">{formatTWD(remaining.toFixed(2))}</span>
                    </div>
                  );
                })()}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>付款歷史</CardTitle>
            </CardHeader>
            <CardContent className="p-0 pt-0">
              {po.payments.length === 0 ? (
                <p className="px-6 py-8 text-center text-sm text-text-3">尚未登記付款</p>
              ) : (
                <>
                  {/* 桌機版 */}
                  <div className="hidden md:block">
                    <Table>
                      <Thead>
                        <Tr>
                          <Th className="pl-6">付款日</Th>
                          <Th>方式</Th>
                          <Th className="text-right">金額</Th>
                          <Th className="pr-6">備註</Th>
                        </Tr>
                      </Thead>
                      <Tbody>
                        {po.payments.map((p) => (
                          <Tr key={p.id}>
                            <Td className="num pl-6 text-text-2">{formatDate(p.paidAt)}</Td>
                            <Td>{p.paymentMethod ?? '—'}</Td>
                            <Td className="num text-right font-semibold">
                              {formatTWD(p.amount.toString())}
                            </Td>
                            <Td className="pr-6 text-text-2">{p.notes ?? '—'}</Td>
                          </Tr>
                        ))}
                      </Tbody>
                    </Table>
                  </div>

                  {/* 手機版：每筆付款一張卡片 */}
                  <ul className="divide-y divide-border md:hidden">
                    {po.payments.map((p) => (
                      <li key={p.id} className="px-4 py-3">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="num text-sm text-text-2">{formatDate(p.paidAt)}</span>
                          <span className="num text-base font-bold text-text">
                            {formatTWD(p.amount.toString())}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-text-3">方式</span>
                          <span className="text-text-2">{p.paymentMethod ?? '—'}</span>
                          {p.notes && <span className="ml-auto truncate text-text-3">{p.notes}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>修改記錄</CardTitle>
            </CardHeader>
            <CardContent>
              {auditLogs.length === 0 ? (
                <p className="py-4 text-center text-sm text-text-3">無修改記錄</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {auditLogs.map((log) => {
                    const u = userMap.get(log.userId);
                    const changes = renderAuditDiff(log.action, log.diff);
                    return (
                      <li
                        key={log.id}
                        className="rounded-md border border-border bg-surface-2 px-4 py-3"
                      >
                        <div className="flex items-center justify-between text-xs text-text-3">
                          <span>
                            <b className="text-text">{actionLabel(log.action)}</b>
                            <span className="mx-1.5">·</span>
                            {u?.name ?? u?.email ?? '系統'}
                          </span>
                          <time className="num">
                            {formatDate(log.createdAt)}{' '}
                            {new Date(log.createdAt).toLocaleTimeString('zh-TW', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </div>
                        {changes.length > 0 && (
                          <ul className="mt-2 space-y-1">
                            {changes.map((c, i) => (
                              <li key={i} className="flex gap-2">
                                <span className="w-20 shrink-0 text-text-3">{c.label}</span>
                                <span className="text-text">{c.text}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border bg-surface px-4 py-3">
      <div className="text-xs text-text-3">{label}</div>
      <div className="mt-1 font-semibold text-text">{value}</div>
    </div>
  );
}
