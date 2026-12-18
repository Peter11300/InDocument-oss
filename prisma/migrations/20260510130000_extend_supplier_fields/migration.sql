-- CreateEnum
CREATE TYPE "SupplierCategory" AS ENUM ('PRODUCE', 'SEAFOOD', 'MEAT', 'DRY_GOODS', 'BEVERAGE', 'PACKAGING', 'OTHER');

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "address" TEXT,
ADD COLUMN     "bankAccountName" TEXT,
ADD COLUMN     "bankAccountNumber" TEXT,
ADD COLUMN     "bankName" TEXT,
ADD COLUMN     "category" "SupplierCategory",
ADD COLUMN     "email" TEXT,
ADD COLUMN     "lineId" TEXT,
ADD COLUMN     "mobile" TEXT;

