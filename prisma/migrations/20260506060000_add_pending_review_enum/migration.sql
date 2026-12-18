-- 加新 enum 值 PENDING_REVIEW，用於 OCR 自動建立的進貨單。
-- 區分手動「儲存草稿」(DRAFT) 與 OCR 自動建立 (PENDING_REVIEW)。
--
-- ⚠️ ALTER TYPE ADD VALUE 在 Postgres 14+ 雖可跑在 transaction 中，
--    但「新值不能在同 transaction 內被 SELECT/UPDATE/INSERT 使用」。
--    所以資料遷移（把既有 DRIVE_AUTO+DRAFT 改成 PENDING_REVIEW）放下一個 migration。

-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PENDING_REVIEW';
