-- 發票號碼只在「還有效」的單之間不可重複。
-- 原本作廢／捨棄的單仍佔住號碼：作廢後照手冊重建同一張發票會失敗，捨棄模糊照片後重拍也會被當重複。
--
-- Prisma 5 無法表達 WHERE 條件，所以 schema.prisma 已拿掉對應的 @@unique（migrate diff 會忽略部分索引，不會 drift）。
-- 條件比原本寬鬆，既有資料一定符合，不會建立失敗。

DROP INDEX "purchase_orders_userId_externalId_key";
CREATE UNIQUE INDEX "purchase_orders_userId_externalId_key"
  ON "purchase_orders" ("userId", "externalId")
  WHERE "voidedAt" IS NULL AND "discardedAt" IS NULL;

DROP INDEX "purchase_orders_userId_invoiceNumber_key";
CREATE UNIQUE INDEX "purchase_orders_userId_invoiceNumber_key"
  ON "purchase_orders" ("userId", "invoiceNumber")
  WHERE "voidedAt" IS NULL AND "discardedAt" IS NULL;
