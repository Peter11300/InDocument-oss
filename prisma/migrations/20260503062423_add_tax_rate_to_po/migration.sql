-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "taxIncluded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxRate" DECIMAL(5,4) NOT NULL DEFAULT 0.05;
