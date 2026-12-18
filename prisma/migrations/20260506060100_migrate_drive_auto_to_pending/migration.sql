-- 把既有 DRIVE_AUTO+DRAFT 的 PO 改為 PENDING_REVIEW（如果有的話）。
-- 必須跟 ADD VALUE 分開 migration，因為 ADD VALUE 後新值不能在同 transaction 中使用。

UPDATE "purchase_orders"
SET status = 'PENDING_REVIEW'
WHERE "sourceType" = 'DRIVE_AUTO' AND status = 'DRAFT';
