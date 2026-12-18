#!/bin/bash
# deploy.sh — InDocument production 部署腳本（idempotent，可重複跑）。
# 在 VPS 上執行：
#   ssh deploy@<your-vps-ip>
#   cd /opt/indocument
#   git pull        # 或 rsync 把新 code 推上來，下面再做
#   bash scripts/deploy.sh
#
# 此腳本：
#   1. Pre-flight：檢查 .env、檢查資料是否違反新 CHECK constraint
#   2. 備份 DB
#   3. Build + 重啟 app（自動跑 prisma migrate deploy）
#   4. 等 health check 綠燈
#   5. 跑 smoke test
#
# 任何一步失敗就 abort，可參考 docs/RUNBOOK.md「緊急回滾」段。

set -euo pipefail

PROJECT_ROOT="${PROJECT_ROOT:-/opt/indocument}"
BACKUP_DIR="${PROJECT_ROOT}/backups"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
PUBLIC_URL="${PUBLIC_URL:-https://your-domain.example}"

cd "$PROJECT_ROOT"

color() { printf "\033[%sm%s\033[0m\n" "$1" "$2"; }
ok()   { color "32" "✅ $*"; }
warn() { color "33" "⚠️  $*"; }
fail() { color "31" "❌ $*"; exit 1; }
step() { echo ""; color "36" "==> $*"; }

# --------------------------------------------------
step "Step 0: 確認當前目錄"
[[ -f docker-compose.yml ]] || fail "找不到 docker-compose.yml，PROJECT_ROOT=$PROJECT_ROOT 對嗎？"
ok "在 $PROJECT_ROOT"

# --------------------------------------------------
step "Step 1: 檢查必填環境變數"
[[ -f .env ]] || fail "缺 .env"

# 這些是 .env 必填——DATABASE_URL / AUTH_URL 由 docker-compose.yml 用 ${DB_PASSWORD} / ${PUBLIC_URL} 動態組成，不在 .env 內
REQUIRED_VARS=(
  AUTH_SECRET
  GOOGLE_CLIENT_ID
  GOOGLE_CLIENT_SECRET
  DB_PASSWORD
  MINIO_ROOT_USER
  MINIO_ROOT_PASSWORD
  MINIO_APP_USER
  MINIO_APP_PASSWORD
  PUBLIC_URL
  PUBLIC_HOST
)

# shellcheck disable=SC1091
set -a; source .env; set +a

MISSING=()
for v in "${REQUIRED_VARS[@]}"; do
  if [[ -z "${!v:-}" ]]; then
    MISSING+=("$v")
  fi
done

if (( ${#MISSING[@]} > 0 )); then
  fail "缺以下環境變數：${MISSING[*]}"
fi

# Drive 同步條件式必填（v4 plan）
if [[ "${DRIVE_SYNC_ENABLED:-false}" == "true" ]]; then
  DRIVE_MISSING=()
  for v in GEMINI_API_KEY CRON_SECRET; do
    [[ -z "${!v:-}" ]] && DRIVE_MISSING+=("$v")
  done
  if (( ${#DRIVE_MISSING[@]} > 0 )); then
    fail "DRIVE_SYNC_ENABLED=true 但缺：${DRIVE_MISSING[*]}"
  fi
  if (( ${#CRON_SECRET} < 24 )); then
    fail "CRON_SECRET 至少 24 字元"
  fi
fi

# 強度驗證（與 src/lib/env.ts 對齊）
if (( ${#AUTH_SECRET} < 16 )); then
  fail "AUTH_SECRET 至少 16 字元"
fi
if (( ${#MINIO_APP_PASSWORD} < 8 )); then
  fail "MINIO_APP_PASSWORD 至少 8 字元"
fi
ok ".env 看起來齊全"

# --------------------------------------------------
step "Step 2: 容器健康"
docker compose ps
if ! docker compose ps postgres 2>&1 | grep -q "Up"; then
  fail "postgres 沒起來，先 docker compose up -d postgres"
fi
ok "postgres 在線"

# --------------------------------------------------
step "Step 3: 資料完整性 pre-flight（檢查 CHECK constraint 不會炸）"
# ⚠️ Prisma 用 camelCase quoted column 名（"paidAmount"），不是 snake_case
VIOLATIONS=$(docker compose exec -T postgres psql -U erp -d erp -tA <<'SQL'
SELECT COUNT(*) FROM "purchase_orders"
WHERE "paidAmount" > "total" OR "paidAmount" < 0;
SQL
)
VIOLATIONS=$(echo "$VIOLATIONS" | tr -d '[:space:]')

if [[ "$VIOLATIONS" != "0" ]]; then
  warn "發現 $VIOLATIONS 筆資料違反 paidAmount <= total"
  docker compose exec -T postgres psql -U erp -d erp <<'SQL'
SELECT id, "orderNumber", "total"::text, "paidAmount"::text, status
FROM "purchase_orders"
WHERE "paidAmount" > "total" OR "paidAmount" < 0
LIMIT 20;
SQL
  fail "請先修正以上資料（手動 UPDATE 或刪除多餘 Payment）後再跑此腳本"
fi
ok "資料乾淨，CHECK constraint migration 可安全執行"

# --------------------------------------------------
step "Step 4: 備份 DB（出事好回滾）"
mkdir -p "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/pre-deploy-$TIMESTAMP.sql.gz"
docker compose exec -T postgres pg_dump -U erp erp | gzip > "$BACKUP_FILE"
SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
ok "已備份至 $BACKUP_FILE ($SIZE)"

# --------------------------------------------------
step "Step 5: Build + 重啟 app（migrate 會在容器啟動時自動跑）"
docker compose up -d --build app

# --------------------------------------------------
step "Step 6: 等 app 就緒"
for i in {1..30}; do
  if docker compose logs app --tail=50 2>&1 | grep -q "Ready in"; then
    ok "app 就緒（第 $i 次嘗試）"
    break
  fi
  if docker compose logs app --tail=20 2>&1 | grep -qE "(env\] 啟動環境變數驗證失敗|migration failed|Error)"; then
    docker compose logs app --tail=80
    fail "app 啟動失敗，看上方 log"
  fi
  sleep 2
  if [[ $i -eq 30 ]]; then
    docker compose logs app --tail=80
    fail "app 60 秒內沒就緒，看上方 log"
  fi
done

# --------------------------------------------------
step "Step 7: Smoke test"
if [[ -f scripts/smoke-test.sh ]]; then
  bash scripts/smoke-test.sh "$PUBLIC_URL"
else
  warn "找不到 smoke-test.sh，跳過"
fi

# --------------------------------------------------
step "完成"
ok "部署成功。最近 commit："
git log --oneline -3 2>/dev/null || echo "(非 git repo)"
echo ""
echo "回滾指令（萬一）："
echo "  docker compose down app"
echo "  gunzip < $BACKUP_FILE | docker compose exec -T postgres psql -U erp erp"
echo "  git reset --hard <previous-sha> && docker compose up -d --build app"
