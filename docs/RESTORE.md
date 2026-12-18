# 從 B2 還原 DB + MinIO

## 前置

- 確認你有：B2 access key、GPG passphrase（`/opt/indocument/.backup-key`）
- 安裝 rclone 並設定 b2 remote

## Step 1: 從 B2 拉備份

```bash
rclone ls b2:$B2_BUCKET/postgres/ | sort | tail -5
# 找最新的 postgres-YYYY-MM-DD.sql.gz.gpg
rclone copy "b2:$B2_BUCKET/postgres/postgres-2026-04-30.sql.gz.gpg" /tmp/
```

## Step 2: 解開 + 還原 Postgres

```bash
# 停 app 避免寫入衝突
docker compose stop app

# 解 gpg + gunzip + psql
gpg --batch --decrypt --passphrase-file /opt/indocument/.backup-key /tmp/postgres-2026-04-30.sql.gz.gpg \
  | gunzip \
  | docker compose exec -T postgres psql -U erp -d erp

# 重啟 app
docker compose up -d app
```

## Step 3: 還原 MinIO

```bash
# 同步 b2 → minio 容器資料夾
rclone sync b2:$B2_BUCKET/minio/ /opt/indocument/data/minio/

# 重啟讓 MinIO 重新索引
docker compose restart minio
```

## Step 4: 驗證

```bash
# DB 行數
docker compose exec postgres psql -U erp -d erp -c "SELECT COUNT(*) FROM purchase_orders;"

# MinIO 物件
docker compose exec minio mc ls local/receipts | wc -l

# 整體健康檢查
curl https://your-domain.example/api/health
```

## 常見問題

### gpg: decryption failed

GPG passphrase 錯。確認 `/opt/indocument/.backup-key` 與當初備份時一致。
建議把 backup-key 抄一份在 1Password，避免本機掛了取不到。

### psql 報 relation already exists

先 `DROP DATABASE erp` 再重建，或加 `--clean` 給 pg_dump（建議備份時就加）。
