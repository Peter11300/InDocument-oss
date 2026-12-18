import { z } from 'zod';

export const payablesQuerySchema = z.object({
  view: z.enum(['due-list', 'monthly', 'by-supplier', 'aging']).default('due-list'),
});

export type PayablesQuery = z.infer<typeof payablesQuerySchema>;
