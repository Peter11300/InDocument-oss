-- 新增 PurchaseOrder 的付款條件快照欄位，並從 Supplier 一次性回填既有資料。
-- 設計理由：dueDate 是「結果」、paymentTermType 是「原因」。單純存 dueDate 在
-- 報表（依條件分群）與審計（這張單為什麼是月結）兩面都會吃虧。

ALTER TABLE "purchase_orders"
  ADD COLUMN "paymentTermType" "PaymentTermType",
  ADD COLUMN "paymentTermDays" INTEGER;

-- 一次性回填：把既有 PO 的條件對齊當下廠商主檔（最佳近似）
UPDATE "purchase_orders" po
SET "paymentTermType" = s."paymentTermType",
    "paymentTermDays" = s."paymentTermDays"
FROM "suppliers" s
WHERE po."supplierId" = s."id"
  AND po."paymentTermType" IS NULL;
