-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "confidenceLevel" TEXT,
ADD COLUMN     "extractionMethod" TEXT,
ADD COLUMN     "invoiceDate" DATE,
ADD COLUMN     "invoiceNumber" TEXT,
ADD COLUMN     "invoiceRandomCode" TEXT;

-- CreateTable
CREATE TABLE "known_merchants" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taxId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "paymentTermType" "PaymentTermType",
    "paymentTermDays" INTEGER,
    "seenCount" INTEGER NOT NULL DEFAULT 1,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supplierId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "known_merchants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "known_merchants_userId_lastSeenAt_idx" ON "known_merchants"("userId", "lastSeenAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "known_merchants_userId_taxId_key" ON "known_merchants"("userId", "taxId");

-- CreateIndex
CREATE INDEX "purchase_orders_userId_status_confidenceLevel_idx" ON "purchase_orders"("userId", "status", "confidenceLevel");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_userId_invoiceNumber_key" ON "purchase_orders"("userId", "invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_userId_taxId_key" ON "suppliers"("userId", "taxId");

-- AddForeignKey
ALTER TABLE "known_merchants" ADD CONSTRAINT "known_merchants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "known_merchants" ADD CONSTRAINT "known_merchants_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

