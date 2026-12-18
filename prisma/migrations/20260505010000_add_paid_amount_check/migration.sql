-- DB 層最後一道網：paidAmount 必須在 [0, total] 之間。
-- 即使 application 層有並發鎖、Decimal 累加、Zod 驗證都失靈，
-- DB 仍會拒絕寫入超量或負值。
--
-- 注意：作廢 PO 的 paidAmount 已在 D1 中歸零，所以此約束對 voidedAt 也成立。

ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_paid_amount_nonneg"
    CHECK ("paidAmount" >= 0),
  ADD CONSTRAINT "purchase_orders_paid_amount_lte_total"
    CHECK ("paidAmount" <= "total");
