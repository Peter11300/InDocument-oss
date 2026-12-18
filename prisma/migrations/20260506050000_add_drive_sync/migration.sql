-- v4 plan：Google Drive 自動 OCR 同步
-- User 加 6 欄、PurchaseOrder 加 4 欄、新表 drive_files、enum DRIVE_AUTO
--
-- ⚠️ ALTER TYPE ... ADD VALUE 在同一 transaction 內不能使用新值；
-- 本 migration 只「宣告」DRIVE_AUTO，不 INSERT 該值，所以可在同 tx 跑。

-- AlterEnum
ALTER TYPE "PurchaseOrderSource" ADD VALUE 'DRIVE_AUTO';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "discardedAt" TIMESTAMP(3),
ADD COLUMN     "driveFileId" TEXT,
ADD COLUMN     "ocrConfidence" JSONB,
ADD COLUMN     "ocrRawText" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "driveAuthInvalid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "driveFolderId" TEXT,
ADD COLUMN     "driveFolderName" TEXT,
ADD COLUMN     "driveLastSyncAt" TIMESTAMP(3),
ADD COLUMN     "driveSyncEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ocrConsentAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "drive_files" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "driveModifiedTime" TIMESTAMP(3) NOT NULL,
    "fileHash" TEXT,
    "status" TEXT NOT NULL,
    "ocrProvider" TEXT,
    "extractorProvider" TEXT,
    "errorCode" TEXT,
    "rawResponse" TEXT,
    "attachmentId" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drive_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "drive_files_userId_processedAt_idx" ON "drive_files"("userId", "processedAt");

-- CreateIndex
CREATE INDEX "drive_files_userId_fileHash_idx" ON "drive_files"("userId", "fileHash");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_driveFileId_key" ON "purchase_orders"("driveFileId");

-- CreateIndex
CREATE INDEX "purchase_orders_userId_status_sourceType_discardedAt_idx" ON "purchase_orders"("userId", "status", "sourceType", "discardedAt");

-- AddForeignKey
ALTER TABLE "drive_files" ADD CONSTRAINT "drive_files_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
