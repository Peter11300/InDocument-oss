import type { PurchaseOrderSource } from '@prisma/client';

/** 系統自動建立、要進「待確認收件匣」的草稿來源。新增來源只改這裡。 */
export const AUTO_DRAFT_SOURCES: PurchaseOrderSource[] = ['DRIVE_AUTO', 'OCR'];
