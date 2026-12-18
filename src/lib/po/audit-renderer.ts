/**
 * 把 audit log 的 diff JSON 翻成人話。
 *
 * 例：
 *   { before: { notes: null, dueDate: '2026-05-30' },
 *     after:  { notes: '加急',  dueDate: '2026-06-15' } }
 *  ↓
 *   [
 *     { label: '備註',   text: '從 (空) 改為「加急」' },
 *     { label: '到期日', text: '從 2026/05/30 改為 2026/06/15' },
 *   ]
 */

import { formatDate, formatTWD, t } from '@/lib/i18n/zh-TW';

type Diff = {
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
};

export type AuditChange = {
  label: string;
  text: string;
};

const FIELD_LABELS: Record<string, string> = {
  notes: '備註',
  dueDate: '到期日',
  orderDate: '進貨日期',
  orderNumber: '進貨單號',
  invoiceNumber: '發票號碼',
  supplier: '供應商',
  name: '名稱',
  contactName: '聯絡人',
  phone: '電話',
  mobile: '行動電話',
  taxId: '統編',
  category: '商品類別',
  paymentTermType: '付款條件',
  paymentTermDays: '付款天數',
  total: '總額',
  itemsCount: '品項數',
  itemCount: '品項數',
  status: '狀態',
  voidedAt: '作廢時間',
  voidedReason: '作廢原因',
  amount: '金額',
  purchaseOrderId: '進貨單',
  paidAt: '付款日',
  paymentMethod: '付款方式',
  batchPost: '批次過帳',
  deleted: '已刪除',
  provider: '登入方式',
  email: '帳號信箱',
  isNewUser: '首次登入',
};

const STATUS_LABELS: Record<string, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待確認',
  CONFIRMED: '已確認',
  CANCELLED: '已作廢',
};

function formatValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '(空)';
  if (typeof v === 'boolean') return v ? '是' : '否';

  switch (field) {
    case 'dueDate':
    case 'orderDate':
    case 'paidAt':
    case 'voidedAt':
      return formatDate(typeof v === 'string' ? v : String(v));
    case 'total':
    case 'amount':
      return formatTWD(String(v), true);
    case 'status':
      return STATUS_LABELS[String(v)] ?? String(v);
    case 'paymentTermType':
      return t.paymentTerm[String(v) as keyof typeof t.paymentTerm] ?? String(v);
    default:
      return typeof v === 'string' ? `「${v}」` : String(v);
  }
}

export function renderAuditDiff(action: string, diffJson: unknown): AuditChange[] {
  const diff = (diffJson ?? {}) as Diff;
  const changes: AuditChange[] = [];

  // 「修改進貨單」型：before / after 對應欄位
  if (diff.before || diff.after) {
    const fields = new Set<string>([
      ...Object.keys(diff.before ?? {}),
      ...Object.keys(diff.after ?? {}),
    ]);

    for (const f of fields) {
      const label = FIELD_LABELS[f] ?? f;
      const beforeV = diff.before?.[f];
      const afterV = diff.after?.[f];

      // 特殊：itemsCount 顯示「明細從 N 項改為 M 項」
      if (f === 'itemsCount') {
        changes.push({
          label: '進貨明細',
          text: `從 ${beforeV ?? 0} 項改為 ${afterV ?? 0} 項`,
        });
        continue;
      }

      changes.push({
        label,
        text: `從 ${formatValue(f, beforeV)} 改為 ${formatValue(f, afterV)}`,
      });
    }
    return changes;
  }

  // 付款建立 / 刪除型：扁平欄位
  if (action === 'PAYMENT_CREATED') {
    const obj = diffJson as Record<string, unknown>;
    if (obj.amount !== undefined) {
      changes.push({ label: '付款金額', text: formatTWD(String(obj.amount), true) });
    }
    if (obj.batchPost) {
      changes.push({ label: '來源', text: '批次過帳' });
    }
    return changes;
  }

  if (action === 'PAYMENT_DELETED') {
    const obj = diffJson as { deleted?: { amount?: string } };
    if (obj.deleted?.amount) {
      changes.push({
        label: '已刪除付款',
        text: formatTWD(obj.deleted.amount, true),
      });
    }
    return changes;
  }

  return changes;
}

export function actionLabel(action: string): string {
  switch (action) {
    case 'PURCHASE_ORDER_UPDATED': return '修改進貨單';
    case 'PURCHASE_ORDER_VOIDED':  return '作廢進貨單';
    case 'PAYMENT_CREATED':         return '新增付款';
    case 'PAYMENT_DELETED':         return '刪除付款';
    default: return action;
  }
}
