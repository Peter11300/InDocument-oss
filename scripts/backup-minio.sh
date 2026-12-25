#!/bin/bash
# backup-minio.sh — 每日 MinIO 同步到 B2（收據圖檔）
# cron: 0 4 * * * /opt/indocument/scripts/backup-minio.sh >> /opt/indocument/backups/minio-sync.log 2>&1

set -euo pipefail

if [[ -z "${B2_BUCKET:-}" ]]; then
  echo "未設 B2_BUCKET，跳過"
  exit 0
fi

if ! command -v rclone &>/dev/null; then
  echo "❌ rclone 未安裝。請：curl https://rclone.org/install.sh | sudo bash"
  exit 1
fi

# rclone config 必須事先設好 b2 remote 與本機 minio remote
rclone sync minio:receipts "b2:$B2_BUCKET/minio/" --progress
echo "✅ MinIO → B2 同步完成"
