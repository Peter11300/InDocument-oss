-- 重試次數。舊程式不認得這一欄也能照常寫入（有預設值），新舊版並存沒有問題
ALTER TABLE "drive_files" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

-- 已經試了一天以上還失敗的，直接用「一天一次」的步調；從 0 起算的話，升級當天會集中重試、吃掉使用者的額度
UPDATE "drive_files" SET "attempts" = 8
WHERE "status" = 'failed' AND "processedAt" - "driveModifiedTime" > INTERVAL '1 day';
