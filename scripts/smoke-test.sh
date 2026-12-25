#!/bin/bash
# smoke-test.sh — 部署後快速 curl 健康檢查
# 用法：./scripts/smoke-test.sh https://your-domain.example

set -euo pipefail

BASE_URL="${1:-http://localhost:3010}"
PASS=0; FAIL=0

check() {
  local name="$1"
  local url="$2"
  local expected_status="$3"
  local actual=$(curl -s -o /dev/null -w "%{http_code}" "$url")
  if [[ "$actual" == "$expected_status" ]]; then
    echo "✅ $name ($actual)"
    PASS=$((PASS + 1))
  else
    echo "❌ $name (expected $expected_status, got $actual)"
    FAIL=$((FAIL + 1))
  fi
}

check_post() {
  local name="$1"
  local url="$2"
  local expected_status="$3"
  local body="${4:-{}}"
  local actual=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST -H 'Content-Type: application/json' -d "$body" "$url")
  if [[ "$actual" == "$expected_status" ]]; then
    echo "✅ $name ($actual)"
    PASS=$((PASS + 1))
  else
    echo "❌ $name (expected $expected_status, got $actual)"
    FAIL=$((FAIL + 1))
  fi
}

echo "=== Smoke test against $BASE_URL ==="

# 公開端點
check "health endpoint"          "$BASE_URL/api/health"               "200"
check "/ → /payables redirect"   "$BASE_URL/"                          "307"
check "/login 公開可達"          "$BASE_URL/login"                     "200"

# 受保護頁面：未登入 redirect
check "/payables 未登入需轉址"  "$BASE_URL/payables"                  "307"

# 受保護 API：未登入 401（不是 307 也不是 500）
# ⚠️ 若任一個 API 回 500 表示 raw SQL 或啟動環境壞掉（如 column 名錯）
check "/api/payables 未登入 401"     "$BASE_URL/api/payables"            "401"
check "/api/purchase-orders GET 401" "$BASE_URL/api/purchase-orders"     "401"

# POST endpoint 用 POST 打才不會回 405；驗證未登入（401）優先於 invalid body（400）
check_post "POST /api/payments 未登入 401" "$BASE_URL/api/payments" "401"
check_post "POST /api/purchase-orders 未登入 401" "$BASE_URL/api/purchase-orders" "401"

# 靜態
check "靜態資源可達"             "$BASE_URL/_next/static/index.txt"    "404"
check "favicon"                  "$BASE_URL/favicon.ico"               "200"

echo ""
echo "結果：$PASS pass / $FAIL fail"

if (( FAIL > 0 )); then
  echo ""
  echo "🚨 有失敗。如果是 API 回 500 而非 401/400，可能是："
  echo "  - raw SQL column 名錯（snake_case vs camelCase）"
  echo "  - env 驗證壞（DATABASE_URL / AUTH_SECRET 缺）"
  echo "  - migration 沒跑（CHECK constraint 失敗）"
  echo "  → 進 VPS 看 docker compose logs app"
fi

exit $FAIL
