-- 回填：部署前就手動改過到期日的待確認草稿標為手動，確認時才不會被依付款條件重算蓋掉。
-- 依據：這次之前，OCR／Drive 建的草稿一律 dueDate = orderDate；兩者不同代表使用者改過。
UPDATE "purchase_orders"
SET "dueDateManual" = true
WHERE "status" = 'PENDING_REVIEW'
  AND "dueDate" <> "orderDate"
  AND "dueDateManual" = false;
