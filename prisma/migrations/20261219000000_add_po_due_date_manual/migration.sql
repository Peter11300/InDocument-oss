-- 使用者手動改過到期日的旗標。確認草稿時，false 才依付款條件重算到期日。
-- 既有資料一律 false：已確認的單不受影響（只有確認草稿時會用到這個欄位）。
ALTER TABLE "purchase_orders" ADD COLUMN "dueDateManual" BOOLEAN NOT NULL DEFAULT false;
