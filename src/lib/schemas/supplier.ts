import { z } from 'zod';
import { requiredName } from './common';

export const paymentTermTypeSchema = z.enum(['CASH', 'NET_DAYS', 'EOM_NET_DAYS', 'CUSTOM']);

export const supplierCategorySchema = z.enum([
  'PRODUCE',
  'SEAFOOD',
  'MEAT',
  'DRY_GOODS',
  'BEVERAGE',
  'PACKAGING',
  'OTHER',
]);

export type SupplierCategory = z.infer<typeof supplierCategorySchema>;

/** 中文標籤對應，給 UI 顯示用 */
export const SUPPLIER_CATEGORY_LABEL: Record<SupplierCategory, string> = {
  PRODUCE: '蔬果',
  SEAFOOD: '海鮮',
  MEAT: '肉品',
  DRY_GOODS: '乾貨',
  BEVERAGE: '飲料',
  PACKAGING: '包材',
  OTHER: '其他',
};

/**
 * 選填欄位：空字串 → null（清掉），沒送 → undefined（PATCH 時保留現值）。
 * 不可把空字串轉成 undefined：Prisma 會跳過該欄，使用者清空電話按儲存後舊值還在。
 */
const clearable = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === '' ? null : v), schema.nullable().optional());

export const createSupplierSchema = z.object({
  name: requiredName(100),
  contactName: clearable(z.string().max(100)),
  phone: clearable(z.string().max(50)),
  taxId: clearable(z.string().max(20)),
  paymentTermType: paymentTermTypeSchema.default('CASH'),
  paymentTermDays: z.coerce.number().int().min(0).max(365).default(0),
  notes: clearable(z.string().max(1000)),
  // v1.4 擴充欄位
  address: clearable(z.string().max(200)),
  email: clearable(z.string().email().max(200)),
  mobile: clearable(z.string().max(50)),
  lineId: clearable(z.string().max(100)),
  category: clearable(supplierCategorySchema),
  bankName: clearable(z.string().max(100)),
  bankAccountNumber: clearable(z.string().max(50)),
  bankAccountName: clearable(z.string().max(100)),
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
