-- 熱路徑索引：讀取量只跟「未付筆數／當天筆數」有關，不跟歷史總量有關（tests/integration/scale.test.ts 守著）。
--
-- 兩個都是原地替換，不增加寫入時要維護的索引數。

-- 1. 應付帳款：只收「已確認、未作廢、未付清」的單。條件要與 payables／dashboard 的 SQL 一致。
--    原本的 (userId, dueDate) 是 (userId, dueDate, status) 的前綴，本來就多餘。
--    Prisma 5 寫不出 WHERE，schema.prisma 已拿掉對應的 @@index。
DROP INDEX "purchase_orders_userId_dueDate_idx";
CREATE INDEX "purchase_orders_userId_dueDate_idx"
  ON "purchase_orders" ("userId", "dueDate")
  INCLUDE ("supplierId", "total", "paidAmount")
  WHERE "voidedAt" IS NULL AND "discardedAt" IS NULL AND status = 'CONFIRMED' AND "paidAmount" < "total";

-- 2. 取下一個單號用 LIKE 'P-20261220-%'。資料庫定序不是 C 時，一般索引不能做前綴搜尋，會掃完整家店的單號。
DROP INDEX "purchase_orders_userId_orderNumber_key";
CREATE UNIQUE INDEX "purchase_orders_userId_orderNumber_key"
  ON "purchase_orders" ("userId", "orderNumber" text_pattern_ops);
