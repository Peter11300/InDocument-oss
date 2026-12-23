# Runbook — 部署 SOP + 故障排除

## 服務狀態檢查（每天可順手跑）

```bash
ssh deploy@<VPS_IP>
cd /opt/indocument
docker compose ps                          # 5 個容器都該是 Up（app / postgres / minio / caddy / cron）
curl -s https://your-domain.example/api/health # {"ok":true,"db":"up"}
df -h                                       # 磁碟剩多少
free -h                                     # RAM 用多少
```

## 部署 SOP

### 第一次：VPS bootstrap

```bash
# 在 VPS 上以 root 跑
sudo bash scripts/bootstrap-vps.sh
# Docker + ufw 80/443 + /opt/indocument 結構
```

### 例行部署

```bash
# 本地把改動帶上去（rsync / git push 後 VPS 端 pull / tar 都可）
ssh deploy@<VPS_IP>
cd /opt/indocument
bash scripts/deploy.sh
```

`deploy.sh` 自動做：
1. **Step 1 — env 檢查**：12 個必填 env 都齊（與 `src/lib/env.ts` 對齊）
2. **Step 2 — 容器健康**：postgres 必須 Up
3. **Step 3 — 資料完整性 pre-flight**：`SELECT COUNT(*) FROM purchase_orders WHERE paid_amount > total OR paid_amount < 0`，若 > 0 就停下來，避免 CHECK constraint migration 失敗
4. **Step 4 — DB 備份**：`pg_dump | gzip` 進 `backups/pre-deploy-<timestamp>.sql.gz`
5. **Step 5 — Build + 重啟**：`docker compose up -d --build app`
6. **Step 6 — 等 ready**：grep "Ready in" 或失敗訊息
7. **Step 7 — Smoke test**：8 個 curl 健康檢查

部署中 hot path 約 60-90 秒（build + migrate）。

## 常見故障

### App 容器重啟迴圈

```bash
docker compose logs --tail=100 app
```

依錯誤訊息分類：

| 錯誤訊息 | 原因 | 修法 |
|---|---|---|
| `[env] 啟動環境變數驗證失敗` | `.env` 缺項或值不合 Zod schema | 對照 `src/lib/env.ts` 補齊 |
| `migration failed` 或 `CHECK constraint violation` | DB 既有資料違反新 constraint | 先跑 pre-flight SQL（見下）找出資料、手動修正 |
| `Cannot find module '@prisma/...'` | runner stage 沒帶完整 `@prisma/*` | 確認 Dockerfile 的 `COPY --from=builder /app/node_modules/@prisma` 段沒被改壞 |
| `prisma:warn Prisma failed to detect libssl` | alpine 缺 OpenSSL | Dockerfile 三個 stage 都要 `apk add --no-cache openssl` |
| `Prisma CLI Version : 7.x` 或 `datasource property url is no longer supported` | npx 抓到最新 prisma 7 | CMD 改用 `node node_modules/prisma/build/index.js migrate deploy`（不依賴 PATH） |

修法：
1. 檢查 `/opt/indocument/.env`
2. `docker compose restart app`
3. 還是不行就 `docker compose down && docker compose up -d`

### Postgres 連不上 / 資料違反 CHECK

```bash
docker compose logs --tail=50 postgres
docker compose exec postgres psql -U erp -d erp -c "SELECT 1;"

# 找違反 paidAmount <= total 的 PO
docker compose exec -T postgres psql -U erp -d erp < scripts/check-data-integrity.sql
```

如果 disk 滿了：
```bash
df -h /opt/indocument/data
docker system prune -a --volumes  # ⚠️ 會清未使用的 volume，先確認
```

### MinIO 容量爆

```bash
du -sh /opt/indocument/data/minio
docker compose exec minio mc ls --recursive local/receipts | wc -l
```

### Caddy 起不來

```bash
docker compose logs --tail=50 caddy
```

| 錯誤 | 原因 | 修法 |
|---|---|---|
| `module not registered: http.encoders.br` | `caddy:2-alpine` 不支援 brotli | Caddyfile `encode` 改 `zstd gzip`（不要 br） |
| `Unexpected next token after '{' on same line` | Caddyfile 子指令寫在同一行 | 把 `request_body { max_size 20MB }` 拆多行 |
| `tlsv1 alert internal error` | `tls internal` 沒搭配 `local_certs` global option | Caddyfile global block 加 `local_certs` |

### Cloudflare 521 / 525

| Code | 意思 | 修法 |
|---|---|---|
| **521** | Cloudflare 連不到 origin | 1) 檢查 DNS A record 只有一筆且指 <VPS_IP>；2) `ufw status` 確認 80/443 開；3) origin :80 直接 curl 測 |
| **525** | Cloudflare → origin TLS handshake 失敗 | 用了 Full SSL mode 但 origin 沒開 :443 → Caddyfile 加 `:443 { tls internal }` 或 dashboard 切 Flexible |
| **522** | Cloudflare 連線 timeout | Origin 過載或防火牆擋；`ufw status` |

驗 DNS 唯一：
```bash
TOK="<Cloudflare API token with Zone:DNS:Read>"
ZONE=$(curl -sX GET "https://api.cloudflare.com/client/v4/zones?name=your-domain.example" \
  -H "Authorization: Bearer $TOK" | jq -r '.result[0].id')
curl -sX GET "https://api.cloudflare.com/client/v4/zones/$ZONE/dns_records?type=A&name=your-domain.example" \
  -H "Authorization: Bearer $TOK" | jq '.result[] | {id, content, proxied}'
# 應該只有一筆 content=<VPS_IP>
```

> **注意**：Account-Owned Token 的驗證端點是 `/accounts/<account_id>/tokens/verify`，不是 `/user/tokens/verify`。

### 老闆說「整個慢」

可能：
- VPS RAM 用完 → `free -h` 確認，必要時 `docker compose restart`
- Postgres 慢查詢 → 看 `docker compose logs postgres | grep "duration:"`
- 看板資料 > 2000 筆觸發 take cap → 看 `dashboard/route.ts` 與 `payables/route.ts` 加分頁
- Cloudflare proxy cache 設錯 → dashboard 暫關 proxy（灰雲）測試

## 緊急回滾

### 程式碼回滾

```bash
cd /opt/indocument
# 若有 git：
git log --oneline -5
git reset --hard <commit-sha>
docker compose up -d --build app

# 若沒 git（rsync 部署）：從本地 rsync 舊版本上去
```

回滾到 v1.0.1 或更早（用修改時間當同步進度的版本）時，還要讓舊版重列一次，否則還沒處理的照片會無聲消失（舊版用 `driveLastSyncAt` 當進度，新版每輪都把它寫成現在）。處理過的有紀錄，不會重複建單：

```sql
UPDATE users SET "driveLastSyncAt" = NULL WHERE "driveSyncEnabled";
```

### DB 回滾

```bash
# deploy.sh 每次自動備份在 /opt/indocument/backups/
ls -lt /opt/indocument/backups/ | head -5

# 還原（會覆蓋當前資料）
docker compose down app
gunzip < /opt/indocument/backups/pre-deploy-<timestamp>.sql.gz | \
  docker compose exec -T postgres psql -U erp erp
docker compose up -d app
```

### CHECK constraint 卡住部署

如果 migration 因 CHECK 失敗：
```sql
-- 先找違規資料
SELECT id, total, paid_amount, status FROM purchase_orders
WHERE paid_amount > total OR paid_amount < 0;

-- 修正：把溢付的 paidAmount 砍齊到 total（不刪 Payment 紀錄，AuditLog 保留）
UPDATE purchase_orders SET paid_amount = total
WHERE paid_amount > total;

UPDATE purchase_orders SET paid_amount = 0
WHERE paid_amount < 0;
```

## 完全重灌（最後手段）

```bash
docker compose down
# 不要 -v！會刪資料庫 volume
docker compose up -d --build
# Dockerfile CMD 會自動跑 prisma migrate deploy
```

## 部署過程踩坑速查（v1，2026-05-05）

| # | 症狀 | 根因 | 解法 |
|---|---|---|---|
| 1 | `npm ci` 失敗 `lock file does not satisfy` | package-lock.json transitive deps 不一致 | Dockerfile 改 `npm install --no-audit --no-fund --prefer-offline` |
| 2 | Build 失敗 `Failed to collect page data for /api/auth/[...nextauth]` | Next.js build phase 觸發 `env.ts` 嚴格驗證 | `env.ts` 偵測 `NEXT_PHASE=phase-production-build` 跳過 |
| 3 | `Prisma CLI Version : 7.8.0` + schema validation error | runner stage 沒裝 prisma CLI，npx 抓最新 v7 | Dockerfile 帶完整 `node_modules/@prisma`+`prisma`，CMD 用 `node` 直跑入口 |
| 4 | `prisma:warn Prisma failed to detect libssl` | alpine 預設沒 OpenSSL | 三個 stage 都 `apk add --no-cache openssl` |
| 5 | Build 失敗 `/app/public not found` | 沒 `public/` 資料夾 | 建 `public/.gitkeep` |
| 6 | Caddy 失敗 `module not registered: http.encoders.br` | `caddy:2-alpine` 不含 brotli | `encode br zstd gzip` → `encode zstd gzip` |
| 7 | `/api/*` 未登入回 307 不是 401 | NextAuth `authorized` callback 觸發 redirect | `authorized` 對 `/api/*` 回 `true`，401 由 middleware wrapper 處理 |
| 8 | Cloudflare 521 | DNS 有兩筆 A record（一筆舊 IP） | API 刪除舊的 record |
| 9 | Cloudflare 525 | Cloudflare Full SSL，origin 沒開 :443 | Caddyfile 加 `:443 { tls internal }` + global `local_certs` |
| 10 | Caddyfile 解析失敗 `Unexpected next token after '{' on same line` | `request_body { max_size 20MB }` 寫一行 | 拆多行 |

## 外部服務清單（自架者請填入自己的）

- **VPS**：任一 Ubuntu 22.04+ 主機（IP `<VPS_IP>`，SSH 用 ed25519 key，root 直登關閉）
- **DNS / CDN（選用）**：若走 Cloudflare proxy
  - SSL/TLS mode：Full（origin 用 Caddy `local_certs` 自簽，見 `Caddyfile` 註解）
  - Proxy status：Proxied（橘雲）
  - 不走 Cloudflare 時：Caddy 會自動向 Let's Encrypt 申請憑證，什麼都不用設
- **Google OAuth**：Cloud Console 專案，redirect URI 必須含 `https://your-domain.example/api/auth/callback/google`；Drive scopes 加 `https://www.googleapis.com/auth/drive.file` + `https://www.googleapis.com/auth/drive.readonly`（後者為 Restricted scope，公開上線需 Google CASA Tier 2 審查）。**發布狀態要設成 In production，不要停在 Testing**：Testing 發出的授權 7 天就過期，每個人的 Drive 同步每 7 天斷一次。In production 但還沒通過驗證仍可使用，登入時會出現「未經驗證的應用程式」警告，累計上限 100 位使用者（[Google 說明](https://support.google.com/cloud/answer/15549945)）
- **Gemini API**：https://aistudio.google.com/apikey 取 `GEMINI_API_KEY`（免費方案，非 ZDR；用量上限見下方「用量監控」）
- **Sentry**：（暫無，env 留空）
- **UptimeRobot**：（之後設）

---

## Google Drive 自動同步（v4）排查

### 啟用前必填 env
```
GEMINI_API_KEY=...    # https://aistudio.google.com/apikey 免費申請
CRON_SECRET=...       # openssl rand -base64 32
DRIVE_SYNC_ENABLED=true
```

`scripts/deploy.sh` 啟動時會驗證；缺項直接 fail。

### 檢查 cron 是否在跑
```bash
docker compose logs cron --tail 50
# 預期每 5 分鐘 wget 出去；401 = CRON_SECRET 錯
```

### 手動觸發 cron
```bash
curl -X POST http://localhost:3000/api/cron/drive-sync \
  -H "X-Cron-Secret: $CRON_SECRET"
```

### user 反映「Drive 連結後沒看到 DRAFT」
1. 確認 `User.driveSyncEnabled=true` + `driveAuthInvalid=false`
2. 確認 user 真有把照片放到正確 folder（用 `User.driveFolderId` 比對）
3. 查 DriveFile 紀錄：
```sql
SELECT id, "fileName", status, "errorCode", "processedAt"
FROM drive_files
WHERE "userId" = '<userId>'
ORDER BY "processedAt" DESC LIMIT 20;
```
4. status='failed' 看 errorCode：
   - `EMPTY_OCR_TEXT`：Drive OCR 抓不到文字（純圖案 / 太糊）
   - `FILE_TOO_LARGE`：壓縮後仍 > 2MB
   - `GEMINI_FAILED` / `SCHEMA_FAIL`：Gemini 失敗，看 rawResponse
   - `DRIVE_FILE_GONE`（status='skipped'）：照片已從 Drive 刪除，不再重試
   - `UNKNOWN` 且訊息是「HEIC 解碼…」：照片檔壞掉或格式特殊，請使用者轉成 JPG 重傳

   失敗的照片會自動重試，間隔從 15 分鐘逐次拉長，最長一天一次。

### 用量監控
```sql
SELECT date_trunc('day', "processedAt") AS d,
       COUNT(*) AS files,
       COUNT(*) FILTER (WHERE status='processed') AS ok,
       COUNT(*) FILTER (WHERE status='failed') AS failed
FROM "drive_files"
WHERE "processedAt" > now() - interval '7 days'
GROUP BY 1 ORDER BY 1 DESC;
```

`gemini-3.5-flash-lite` 免費方案：每分鐘 15 次、每日 500 次（2026-12-22 查自 AI Studio，按專案計算）。Google 會調整，以 [AI Studio 的 Rate Limit 頁](https://aistudio.google.com/rate-limit) 為準。

**照片都停在 `OCR_QUOTA_EXCEEDED`** → 看 app 紀錄的 `[gemini] Google 拒絕辨識`：
- `429`：免費額度用完，每日額度在太平洋時間午夜重置
- `402`：專案連結了帳單帳戶且預付餘額用完，儲值或換成免費專案的金鑰
- `403`：金鑰沒有權限，或專案受限、還沒完成驗證，到 AI Studio 檢查該專案

### 緊急停止
```bash
ssh deploy@vps
sed -i 's/DRIVE_SYNC_ENABLED=true/DRIVE_SYNC_ENABLED=false/' /opt/indocument/.env
docker compose restart app
# 或：docker compose stop cron
```

### 升級到付費 OCR
plan v4 對照表 C/D/E/F 方案；在 `src/lib/extract/` 加 provider，env `EXTRACTOR_MODEL` 切換。

### Drive 授權失效
授權過期、被使用者撤銷，或同意畫面沒勾 Drive 權限時：
1. server 自動寫 `User.driveAuthInvalid=true`，cron 跳過該 user；`driveSyncEnabled` 與 `driveLastSyncAt` 不動
2. 每一頁上方出現「Google Drive 授權已失效」，點進 `/settings/drive` 按「重新連結」
3. 重新登入拿到新授權後自動清掉標記，斷線期間的照片與之前失敗的照片都會補處理

**每個人都在登入後第 7 天斷線** → OAuth 發布狀態還在 Testing，到 https://console.cloud.google.com/auth/audience 按「Publish app」，再請使用者各重新登入一次。

**其他原因的失敗**：cron 回應的 `errors` 大於 0，app log 找 `[drive-sync] 同步失敗`：
```bash
docker compose logs app --since 1h | grep drive-sync
```
同步是否停住（正常每 5 分鐘更新；當天的辨識額度用完時不會更新）：
```sql
SELECT id, "driveAuthInvalid", "driveLastSyncAt" FROM users WHERE "driveSyncEnabled";
```

### Drive sync 30 天 GC
discarded DRAFT 目前是 soft delete (`discardedAt`)；hard delete + 清 MinIO 圖片副本還沒接 cron job（v1.2 backlog）。臨時清法：
```sql
DELETE FROM purchase_orders
WHERE "discardedAt" IS NOT NULL
  AND "discardedAt" < now() - interval '30 days';
-- 對應的 attachment storageKey 要從 attachments 表撈出來，再用 mc rm 清 MinIO
```

---

## OAuth scope 升級踩坑（v1.2）

加新 OAuth scope（如 drive.file 或 drive.readonly）後 user 重新登入卻沒有寫入新 refresh_token 或 scope 的常見問題：

### 症狀 1：`OAuthAccountNotLinked` 錯
登入後 redirect 到 `/login?error=OAuthAccountNotLinked`。

**根因**：清過 Account 表（migrate / debug）但 User row 還在；Auth.js 安全機制偵測到 user (email) 存在但無對應 Account → 拒絕。

**解法**：Google provider 已加 `allowDangerousEmailAccountLinking: true`（單一 OAuth provider 場景安全）。若仍觸發此錯誤，**必須重啟 dev server**（lib/auth.config.ts 改動 hot-reload 不會更新 Auth.js 內部 cache）。

### 症狀 2：DB Account.refresh_token 為 NULL，scope 沒升級
重新登入後查 `accounts` 表發現舊 scope、refresh_token 為 NULL。

**根因**：Auth.js v5 + PrismaAdapter + JWT mode 下，**`linkAccount` 只在第一次登入呼叫**。後續登入即使 callback 拿到新 refresh_token / scope 也不會寫回 DB。

**解法**：`src/lib/auth.ts` 的 `events.signIn` 已加邏輯主動 upsert 新 OAuth tokens（v1.2 引入）。若這段被改掉會再度踩坑。

### 症狀 3：Google 同意頁沒顯示新 scope
user 點「Sign in with Google」直接登入沒看到 scope 同意頁。

**根因**：`prompt=consent` 沒帶或 user 之前已同意過此 OAuth Client 的某 scope，Google 跳過同意頁。

**解法**：請 user 到 https://myaccount.google.com/permissions 移除既有授權，登出後再登入。（不要用網址直接開 `/api/auth/signin/google`，Auth.js v5 只收 POST，會跳到 `error=Configuration`。）

### 症狀 4：scope 升級後 connect 仍 403 `DRIVE_AUTH_INVALID`
DB 看到新 scope + refresh_token 都有，但 `/api/drive/connect` 還是 403。

**根因**：可能是先前 `User.driveAuthInvalid=true` flag 沒被清掉。

**解法**：登入拿到新的 refresh_token、且 Drive 權限都有勾時會自動清掉。若仍卡，手動：
```sql
UPDATE users SET "driveAuthInvalid" = false WHERE email = '<user-email>';
```

### 完全重新測試 OAuth flow（最後手段）
```sql
DELETE FROM accounts WHERE provider='google';
DELETE FROM sessions;
-- User row 保留（業務資料 cascade 會被刪）
```
然後 user 登出後從 `/login` 重新登入。`allowDangerousEmailAccountLinking` 會自動 re-link。
