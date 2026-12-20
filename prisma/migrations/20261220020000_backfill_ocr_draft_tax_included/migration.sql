-- 補正既有的含稅辨識草稿：舊版一律存成「外加 5%」，按下確認後總額會比草稿上看到的多 5%。
--
-- 只改 taxIncluded 這個旗標，草稿上顯示的金額不變；已確認、作廢、捨棄的單都不動。
-- 使用者編輯過的草稿會重算出稅額（taxAmount > 0），不符合條件，也不會被改到。
--
-- 票面總額比較接近「品項合計 × 1.05」的是真的外加稅（只是稅額沒讀到），不可改：規則與 src/lib/po/draft-amounts.ts 相同。
-- 可重複執行：改過的列 taxIncluded 已是 true，不會再符合。

UPDATE "purchase_orders" po
SET "taxIncluded" = true
WHERE po.status = 'PENDING_REVIEW'
  AND po."discardedAt" IS NULL
  AND po."voidedAt" IS NULL
  AND po."sourceType"::text IN ('OCR', 'DRIVE_AUTO')
  AND po."taxIncluded" = false
  AND po."taxRate" = 0.05
  AND po."taxAmount" = 0
  AND po.total > 0
  AND NOT EXISTS (
    SELECT 1 FROM "attachments" a
    WHERE a."purchaseOrderId" = po.id
      AND jsonb_typeof(a."ocrResult" -> 'total') = 'number'
      AND abs((a."ocrResult" ->> 'total')::numeric - po.total * 1.05) < abs((a."ocrResult" ->> 'total')::numeric - po.total)
  );
