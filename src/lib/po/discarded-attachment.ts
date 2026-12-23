import type { Prisma } from '@prisma/client';

/**
 * storageKey 由檔案內容決定且全域唯一：同一個檔案還掛在已捨棄的草稿上時，先放掉，讓新單接手。
 * 不做的話，誤按捨棄後重傳同一張照片會撞唯一索引，被當成重複而丟掉。每條收單路徑都要在建附件之前呼叫。
 */
export async function releaseDiscardedAttachment(tx: Prisma.TransactionClient, userId: string, storageKey: string): Promise<void> {
  await tx.attachment.deleteMany({
    where: { userId, storageKey, purchaseOrder: { discardedAt: { not: null } } },
  });
}
