-- 防重送：新增表單的編號與內容雜湊。舊程式不認得這兩欄也能照常寫入（可以是 null），部署中途新舊並存沒有問題
ALTER TABLE "purchase_orders" ADD COLUMN "clientRequestId" TEXT, ADD COLUMN "clientRequestHash" TEXT;
CREATE UNIQUE INDEX "purchase_orders_userId_clientRequestId_key" ON "purchase_orders"("userId", "clientRequestId");
