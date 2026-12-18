/**
 * Decimal → string boundary helpers。
 * API route 一律用這些，前端拿到的數字都是字串（避免 Decimal JSON 變物件）。
 */

import type {
  PurchaseOrder,
  PurchaseItem,
  Payment,
  Supplier,
  Attachment,
} from '@prisma/client';

type PoLite = Pick<
  PurchaseOrder,
  'subtotal' | 'taxAmount' | 'total' | 'paidAmount' | 'taxRate'
>;

export function serializePoAmounts<T extends PoLite>(po: T) {
  return {
    ...po,
    subtotal: po.subtotal.toFixed(2),
    taxAmount: po.taxAmount.toFixed(2),
    total: po.total.toFixed(2),
    paidAmount: po.paidAmount.toFixed(2),
    taxRate: po.taxRate.toFixed(4),
  };
}

export function serializeItem(it: PurchaseItem) {
  return {
    ...it,
    quantity: it.quantity.toFixed(3),
    unitPrice: it.unitPrice.toFixed(2),
    amount: it.amount.toFixed(2),
  };
}

export function serializePayment(p: Payment) {
  return {
    ...p,
    amount: p.amount.toFixed(2),
  };
}

export type SerializedPo = ReturnType<typeof serializePoAmounts>;
export type SerializedItem = ReturnType<typeof serializeItem>;
export type SerializedPayment = ReturnType<typeof serializePayment>;

// 確保完整 supplier / attachment 也用得到
export type { Supplier, Attachment };
