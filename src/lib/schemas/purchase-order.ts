import { z } from 'zod';
import { decimalString, isoDateString, requiredName } from './common';

const decimalQty = z
  .string()
  .regex(/^\d{1,11}(\.\d{1,3})?$/, '數量必須為非負數，最多 3 位小數');

export const paymentTermTypeEnum = z.enum([
  'CASH',
  'NET_DAYS',
  'EOM_NET_DAYS',
  'CUSTOM',
]);
export type PaymentTermTypeInput = z.infer<typeof paymentTermTypeEnum>;

const paymentTermDaysSchema = z.number().int().min(0).max(365);

export const itemInputSchema = z.object({
  itemCode: z.string().max(50).optional(),
  itemName: requiredName(100),
  unit: z.string().min(1).max(20),
  quantity: decimalQty,
  unitPrice: decimalString,
  notes: z.string().max(500).optional(),
});

export const initialPaymentSchema = z.object({
  amount: decimalString,
  paidAt: isoDateString,
  paymentMethod: z.string().max(50).optional(),
  notes: z.string().max(500).optional(),
  clientRequestId: z.string().min(8).max(128),
});

export type InitialPaymentInput = z.infer<typeof initialPaymentSchema>;

export const createPurchaseOrderSchema = z
  .object({
    supplierId: z.string().cuid().optional(),
    supplierName: requiredName(100).optional(),
    orderDate: isoDateString,
    dueDate: isoDateString.optional(),
    invoiceNumber: z.string().max(50).optional(),
    taxRate: z.string().regex(/^0(\.\d{1,4})?$/).default('0.05'),
    taxIncluded: z.boolean().default(false),
    items: z.array(itemInputSchema).min(1, '至少一個品項'),
    notes: z.string().max(1000).optional(),
    asDraft: z.boolean().default(false),
    initialPayments: z.array(initialPaymentSchema).max(20).optional(),
    // 本單付款條件覆寫：未傳則沿用廠商主檔
    paymentTermType: paymentTermTypeEnum.optional(),
    paymentTermDays: paymentTermDaysSchema.optional(),
    /** 這份表單的編號：同一份再送一次時回原本那張，不會多建。更新前就開著的頁面不會帶 */
    clientRequestId: z.string().min(8).max(128).optional(),
    // simpleAmount 欄位已移除（從未實作對應功能）
  })
  .refine((d) => d.supplierId || d.supplierName, {
    message: '必須提供 supplierId 或 supplierName',
    path: ['supplierName'],
  });

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const voidPurchaseOrderSchema = z.object({
  voidedReason: z.string().min(1).max(500),
  // 已有 Payment 時必須明確同意一併刪除（伺服器仍會 atomically 處理）
  confirmDeletePayments: z.boolean().optional(),
});

export type VoidPurchaseOrderInput = z.infer<typeof voidPurchaseOrderSchema>;

/** 修改進貨單。
 *  - DRAFT 狀態：可改全部欄位
 *  - CONFIRMED 狀態：只能改 notes / dueDate / invoiceNumber / paymentTermType / paymentTermDays
 *    （後兩者跟 dueDate 一同視為「付款條件可後補修正」）
 */
export const updatePurchaseOrderSchema = z.object({
  notes: z.string().max(1000).optional(),
  dueDate: isoDateString.optional(),
  /** 表單明講到期日是否為手動設定（取消「自動」= true）；沒送時，改了 dueDate 就視為手動 */
  dueDateManual: z.boolean().optional(),
  invoiceNumber: z.string().max(50).nullable().optional(),
  supplierId: z.string().cuid().optional(),
  supplierName: requiredName(100).optional(),
  orderDate: isoDateString.optional(),
  taxRate: z.string().regex(/^0(\.\d{1,4})?$/).optional(),
  taxIncluded: z.boolean().optional(),
  items: z.array(itemInputSchema).min(1).optional(),
  confirmDraft: z.boolean().optional(),
  paymentTermType: paymentTermTypeEnum.nullable().optional(),
  paymentTermDays: paymentTermDaysSchema.nullable().optional(),
});

export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const listPurchaseOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  supplierId: z.string().cuid().optional(),
  status: z.enum(['DRAFT', 'PENDING_REVIEW', 'CONFIRMED', 'CANCELLED']).optional(),
});
