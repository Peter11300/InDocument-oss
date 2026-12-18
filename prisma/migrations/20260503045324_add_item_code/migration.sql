-- AlterTable
ALTER TABLE "purchase_items" ADD COLUMN     "itemCode" TEXT;

-- CreateIndex
CREATE INDEX "purchase_items_itemCode_idx" ON "purchase_items"("itemCode");
