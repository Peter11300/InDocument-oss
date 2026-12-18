-- AlterEnum
-- Add audit-action values for supplier CRUD, PO creation, and user login.
-- 每個 ADD VALUE 必須單獨一行（Postgres 不允許在同一交易裡使用同一交易剛新增的 enum 值）。
ALTER TYPE "AuditAction" ADD VALUE 'PURCHASE_ORDER_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'SUPPLIER_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'SUPPLIER_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'SUPPLIER_DELETED';
ALTER TYPE "AuditAction" ADD VALUE 'USER_LOGIN';
