import { z } from 'zod';
import { decimalString, isoDateString } from './common';

export const createPaymentSchema = z.object({
  purchaseOrderId: z.string().cuid(),
  amount: decimalString.refine((v) => Number(v) > 0, '付款金額必須大於 0'),
  paidAt: isoDateString,
  paymentMethod: z.string().max(50).optional(),
  notes: z.string().max(500).optional(),
  // Idempotency key — 前端產 UUID
  clientRequestId: z.string().min(8).max(128),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
