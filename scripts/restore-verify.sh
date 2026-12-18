#!/bin/bash
# restore-verify.sh — 每月驗證備份可還原（避免「備份了卻打不開」）
# cron: 0 5 1 * * /opt/indocument/scripts/restore-verify.sh >> /opt/indocument/backups/restore-verify.log 2>&1

set -euo pipefail

BACKUP_DIR=/opt/indocument/backups
GPG_KEY_PATH="${BACKUP_GPG_KEY_PATH:-/opt/indocument/.backup-key}"
LATEST=$(ls -t "$BACKUP_DIR"/postgres-*.sql.gz.gpg 2>/dev/null | head -1)

if [[ -z "$LATEST" ]]; then
  echo "❌ 找不到備份檔"
  exit 1
fi

echo "驗證最新備份：$LATEST"

# 解開到 staging container
TMPDB="erp_verify_$(date +%s)"
docker run -d --name "$TMPDB" \
  -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp_verify -e POSTGRES_DB=erp \
  postgres:16-alpine

sleep 8

gpg --batch --decrypt --passphrase-file "$GPG_KEY_PATH" "$LATEST" \
  | gunzip \
  | docker exec -i "$TMPDB" psql -U erp -d erp

# 隨便檢查一張表
COUNT=$(docker exec "$TMPDB" psql -U erp -d erp -tAc "SELECT COUNT(*) FROM users;")
echo "✅ 還原成功，users 表 $COUNT 筆"

docker rm -f "$TMPDB"

# 孤兒物件偵測（MinIO 上有但 DB 沒有的 attachment）
# 需要 mc 已設好 alias
if command -v mc &>/dev/null; then
  echo "(可選) 檢查 MinIO 孤兒物件 — 需要實作 attachment key diff"
fi
