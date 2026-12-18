#!/bin/bash
# backup.sh — 每日 PostgreSQL 備份（GPG 加密 + 30 天輪替）
# cron: 0 3 * * * /opt/indocument/scripts/backup.sh >> /opt/indocument/backups/backup.log 2>&1

set -euo pipefail

BACKUP_DIR=/opt/indocument/backups
DATE=$(date +%Y-%m-%d)
GPG_KEY_PATH="${BACKUP_GPG_KEY_PATH:-/opt/indocument/.backup-key}"

mkdir -p "$BACKUP_DIR"

if [[ ! -f "$GPG_KEY_PATH" ]]; then
  echo "❌ GPG 密碼檔不存在: $GPG_KEY_PATH"
  echo "請建立：openssl rand -base64 32 > $GPG_KEY_PATH && chmod 600 $GPG_KEY_PATH"
  exit 1
fi

# Postgres dump → gzip → gpg AES256
docker compose -f /opt/indocument/docker-compose.yml exec -T postgres \
  pg_dump -U erp erp \
  | gzip \
  | gpg --batch --symmetric --cipher-algo AES256 --passphrase-file "$GPG_KEY_PATH" \
  > "$BACKUP_DIR/postgres-$DATE.sql.gz.gpg"

echo "✅ Postgres dump: $BACKUP_DIR/postgres-$DATE.sql.gz.gpg"

# 同時 dump audit_logs 為 CSV（個資法舉證用）
docker compose -f /opt/indocument/docker-compose.yml exec -T postgres \
  psql -U erp -d erp -c "\copy audit_logs TO STDOUT WITH CSV HEADER" \
  | gpg --batch --symmetric --cipher-algo AES256 --passphrase-file "$GPG_KEY_PATH" \
  > "$BACKUP_DIR/audit-$DATE.csv.gpg"

echo "✅ Audit log: $BACKUP_DIR/audit-$DATE.csv.gpg"

# 保留 30 天
find "$BACKUP_DIR" -name "postgres-*.sql.gz.gpg" -mtime +30 -delete
find "$BACKUP_DIR" -name "audit-*.csv.gpg"     -mtime +30 -delete

# 上傳到 Backblaze B2（若有設）
if [[ -n "${B2_BUCKET:-}" ]] && command -v rclone &>/dev/null; then
  rclone copy "$BACKUP_DIR/postgres-$DATE.sql.gz.gpg" "b2:$B2_BUCKET/postgres/" 2>&1
  rclone copy "$BACKUP_DIR/audit-$DATE.csv.gpg"     "b2:$B2_BUCKET/audit/"    2>&1
  echo "✅ B2 sync 完成"
fi
