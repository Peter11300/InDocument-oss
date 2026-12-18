import { z } from 'zod';

const decimalString = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, '金額必須為非負數，最多 2 位小數');

export const createPaymentSchema = z.object({
  purchaseOrderId: z.string().cuid(),
  amount: decimalString,
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式 YYYY-MM-DD'),
  paymentMethod: z.string().max(50).optional(),
  notes: z.string().max(500).optional(),
  // Idempotency key — 前端產 UUID
  clientRequestId: z.string().min(8).max(128),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
