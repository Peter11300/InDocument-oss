-- Ensure per-tenant orderNumber uniqueness (PostgreSQL treats NULLs as distinct)
-- Deduplicate any legacy collisions safely before adding the unique index.
WITH ranked AS (
  SELECT
    id,
    "orderNumber",
    ROW_NUMBER() OVER (PARTITION BY "userId", "orderNumber" ORDER BY "createdAt" ASC, id ASC) AS rn
  FROM "purchase_orders"
  WHERE "orderNumber" IS NOT NULL
)
UPDATE "purchase_orders" po
SET "orderNumber" = po."orderNumber" || '-' || ranked.rn
FROM ranked
WHERE po.id = ranked.id AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "purchase_orders_userId_orderNumber_key"
  ON "purchase_orders"("userId", "orderNumber");
