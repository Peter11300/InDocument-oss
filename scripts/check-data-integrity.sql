-- 部署前在 production DB 跑這支，確認新 CHECK constraint 不會炸。
-- 用法：
--   docker compose exec -T postgres psql -U erp -d erp < scripts/check-data-integrity.sql
--
-- ⚠️ Prisma 預設 column 名是 camelCase quoted（"paidAmount"），不是 snake_case

\echo '=== 1. 違反 paidAmount <= total 的 PO ==='
SELECT id, "orderNumber", "total"::text AS total, "paidAmount"::text AS paid, status, "voidedAt"
FROM "purchase_orders"
WHERE "paidAmount" > "total" OR "paidAmount" < 0
ORDER BY "paidAmount" - "total" DESC
LIMIT 20;

\echo ''
\echo '=== 2. 統計各狀態下的違規筆數 ==='
SELECT
  status,
  COUNT(*) FILTER (WHERE "paidAmount" > "total") AS over_pay,
  COUNT(*) FILTER (WHERE "paidAmount" < 0)       AS negative_paid,
  COUNT(*)                                        AS total_in_status
FROM "purchase_orders"
GROUP BY status;

\echo ''
\echo '=== 3. paymentTermType 欄位是否已存在（B1 migration 是否已跑過）==='
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'purchase_orders'
  AND column_name IN ('paymentTermType', 'paymentTermDays');

\echo ''
\echo '=== 4. AuditLog 最近 10 筆（觀察當前活動）==='
SELECT
  to_char("createdAt", 'YYYY-MM-DD HH24:MI') AS at,
  action,
  "entityType" AS entity_type,
  left("entityId", 12) AS entity
FROM "audit_logs"
ORDER BY "createdAt" DESC
LIMIT 10;
