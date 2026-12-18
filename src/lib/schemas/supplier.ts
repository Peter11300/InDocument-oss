import { z } from 'zod';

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
 * 把空字串視同 undefined（前端表單空欄送 ""，DB 應存 null）
 * Prisma create/update 看到 undefined 會跳過該欄位（保留現值）；
 * 看到 null 才寫 NULL。對 create 來說兩者等效。
 */
const emptyToUndef = (v: unknown) => (v === '' ? undefined : v);

export const createSupplierSchema = z.object({
  name: z.string().min(1).max(100),
  contactName: z.preprocess(emptyToUndef, z.string().max(100).optional()),
  phone: z.preprocess(emptyToUndef, z.string().max(50).optional()),
  taxId: z.preprocess(emptyToUndef, z.string().max(20).optional()),
  paymentTermType: paymentTermTypeSchema.default('CASH'),
  paymentTermDays: z.coerce.number().int().min(0).max(365).default(0),
  notes: z.preprocess(emptyToUndef, z.string().max(1000).optional()),
  // v1.4 擴充欄位
  address: z.preprocess(emptyToUndef, z.string().max(200).optional()),
  email: z.preprocess(emptyToUndef, z.string().email().max(200).optional()),
  mobile: z.preprocess(emptyToUndef, z.string().max(50).optional()),
  lineId: z.preprocess(emptyToUndef, z.string().max(100).optional()),
  category: z.preprocess(emptyToUndef, supplierCategorySchema.optional()),
  bankName: z.preprocess(emptyToUndef, z.string().max(100).optional()),
  bankAccountNumber: z.preprocess(emptyToUndef, z.string().max(50).optional()),
  bankAccountName: z.preprocess(emptyToUndef, z.string().max(100).optional()),
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
