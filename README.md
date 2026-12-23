<p align="center">
  <img src="public/brand/og-image.png" alt="InDocument — 進貨單據與應付帳款管理平台" width="760" />
</p>

<h1 align="center">InDocument</h1>

<p align="center">
  <strong>Self-hosted procurement ledger, accounts payable (AP) dashboard, and Taiwan e-invoice OCR platform.</strong><br />
  開源、可自架的進貨單據、應付帳款管理與台灣電子發票 OCR 辨識平台。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-152f48" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/Next.js-15-111827" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/PostgreSQL-16-1d4ed8" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178c6" alt="TypeScript 5" />
</p>

---

## 簡介 · Overview

**InDocument** 是一套專為中小企業、門市、工作室與團隊設計的**進貨單據與應付帳款（Accounts Payable）管理後台**，不限定特定產業。

從供應商建檔、拍照上傳電子發票／收據自動辨識、人工核對入帳，到依結帳條件追蹤逾期與本週應付、單筆／批次過帳沖銷與不可篡改稽核紀錄，全部整合在一個輕量、可透過 Docker Compose 一鍵自架的 Web 系統內。

- **代管與導入服務 / Hosting & Support**: [loneworkman.com](https://loneworkman.com)
- **Standalone OCR Library**: [`packages/tw-einvoice-vision`](packages/tw-einvoice-vision)（MIT License）

---

## 畫面預覽 · Screenshots

以下畫面皆取自「免帳號示範模式」，供應商與進貨單都是系統自動建立的虛構示範資料，可依下方 Quickstart 在本機看到相同內容。

**應付帳款**：已逾期、7 天內到期與未付總額一眼看完，可直接過帳或登記部分付款。

![應付帳款：依到期日列出供應商、進貨單號、總額、未付金額與付款操作](docs/screenshots/payables-desktop.png)

| 儀表板 | 進貨單明細 |
| --- | --- |
| ![儀表板：本月進貨、應付帳款、7 天內到期與近 6 個月進貨趨勢](docs/screenshots/dashboard-desktop.png) | ![進貨單明細：品項、單價、稅額、合計、已付與未付餘額](docs/screenshots/purchase-order-detail-desktop.png) |
| **供應商管理** | **登入頁** |
| ![供應商管理：類別、聯絡人、電話與付款條件](docs/screenshots/suppliers-desktop.png) | ![登入頁：產品重點與免帳號示範模式](docs/screenshots/login-desktop.png) |

**手機版**：卡片式列表與底部導覽，現場也能查帳、過帳。

<p align="center"><img src="docs/screenshots/payables-mobile.png" width="320" alt="手機版應付帳款：逾期與到期摘要、篩選與卡片式帳款列表" /></p>

---

## 核心功能 · Core Features

### 1. 應付帳款與現金流看板（Accounts Payable）
- **自動推算到期日**：依供應商結帳條件（現金、貨到 N 天、月結 N 天、自訂）自動計算每張單據到期日，並以台灣時區（`Asia/Taipei`）判定逾期與 7 天內到期。
- **即時狀態分類**：區分「未付清 / 已逾期 / 部分已付 / 已付清」，支援點擊頂部指標快速篩選與多欄位排序。
- **單筆與批次過帳**：支援部分付款、尾款一次結清與多筆勾選批次沖帳；資料庫層內建 `CHECK (paidAmount <= total)` 與排序鎖防止超付與併發死鎖。

### 2. 進貨單據與供應商主檔（Procurement & Suppliers）
- **精準金額運算**：前後端全面採用 `decimal.js`，避免浮點誤差；支援外加稅、內含稅、免稅與自訂稅率。
- **台灣統編自動查詢**：新增供應商輸入 8 碼統一編號，自動串接經濟部商工登記公開資料帶入公司／商業名稱與地址。
- **防撞號序號產生**：採用 PostgreSQL `pg_advisory_xact_lock` 搭配 `(userId, orderNumber)` 唯一索引，高併發下保證單號連續不重複。
- **不可篡改稽核軌跡**：每筆建單、修改、確認、付款、作廢與登入皆寫入 `audit_logs`（資料庫層 trigger 禁止 UPDATE / DELETE）。

### 3. 電子發票與收據 OCR 辨識（Gemini Vision）
- **免 Drive OAuth 直傳辨識**：於「待確認」頁直接拍照或拖曳上傳收據（JPEG / PNG / WebP / HEIC），經 magic-bytes 驗證、SHA-256 去重與影像前處理後，由 Gemini Vision 抽取發票號碼、民國轉西元日期、賣方統編、品項明細與稅額，進入人工審核佇列。
- **選配 Google Drive 自動同步**：若團隊習慣將單據存進共用資料夾，可透過 feature flag 啟用 Drive 排程同步（支援高信心度草稿一鍵批次確認）。

### 4. Gemini API 7 層免費額度熔斷保護（Anti-Runaway Budget Guard）
為避免雲端部署或多人同時上傳造成 API 費用失控，系統在所有 `generateContent()` 呼叫前內建 7 層強制保護，預設值全面壓在 **Google AI Studio Free Tier 免費額度內**：

| 保護層 | 機制 | 預設值 | 說明 |
|---|---|---|---|
| 1 | 緊急總開關 | `GEMINI_BUDGET_ENABLED=true` | 改為 `false` 立即凍結全站 AI 呼叫，手動建單不受影響 |
| 2 | 上游熔斷 | 自動 60s 冷卻 | 收到 Google `429`（額度用完）、`402`（預付餘額用完）、`403`（金鑰或專案被擋）**絕不重試**，立即停火並中止當輪排程 |
| 3 | 全站 RPM 節流 | `GEMINI_GLOBAL_RPM_LIMIT=8` | 低於 Free Tier 速率限制，防止短時間突發併發 |
| 4 | 全站每日上限 | `GEMINI_GLOBAL_DAILY_LIMIT=200` | PostgreSQL 單一 transaction 原子預扣（台灣時間 00:00 重置） |
| 5 | 全站每月上限 | `GEMINI_GLOBAL_MONTHLY_LIMIT=3000` | 跨日硬天花板，防異常長期消耗 |
| 6 | 單戶每日上限 | `OCR_DAILY_LIMIT_PER_USER=20` | 避免單一帳號耗盡全站共享額度 |
| 7 | Fail-Closed & 節流 | `thinkingLevel: 'minimal'` / `maxOutputTokens: 2048` | 額度表異常即拒發外部呼叫；預扣不因刪單或失敗退還；記錄真實 `tokensIn/Out` |

> **零費用建議**：在 [Google AI Studio](https://aistudio.google.com/apikey) 建立未綁定 Cloud Billing 信用卡的 Free Tier API Key，即可在 Google 端與系統端雙重鎖死 `$0` 上限。

### 5. 介面與閱讀體驗
- **企業級專業後台**：清晰層次、等寬數字對齊（`tabular-nums`）、`⌘K / Ctrl+K` 快捷搜尋。
- **亮暗主題與大字閱讀模式**：內建亮色／暗色切換與可調字級比例，兼顧桌機高效率作業與手機現場操作（響應式底部導覽列）。

---

## 2 分鐘本機體驗 · Quickstart

不需要網域、不需要 Google OAuth、不需要 MinIO，只需安裝 Docker 即可啟動並自動載入示範資料：

```bash
git clone https://github.com/Peter11300/InDocument-oss.git
cd InDocument-oss
docker compose -f docker-compose.quickstart.yml up --build
```

啟動後開啟 `http://localhost:3010`，點擊 **「免帳號進入示範模式」** 即可完整體驗儀表板、應付帳款、進貨單據與批次過帳。

> **安全提醒**：`DEMO_AUTH_ENABLED=true` 僅供本機試用，切勿在公開網際網路環境開啟。

---

## 正式環境自架部署 · Production Self-Hosting

完整堆疊包含 **Caddy（自動 HTTPS）+ Next.js + PostgreSQL 16 + MinIO（S3 附件儲存）+ Cron Sidecar**。

### 1. 準備環境變數

```bash
cp .env.example .env
```

編輯 `.env` 並填入必要設定（詳見下方變數表）：
- 產生強隨機金鑰：`openssl rand -base64 32`（用於 `AUTH_SECRET`、`DB_PASSWORD`、`CRON_SECRET`）。
- 設定網域 `PUBLIC_HOST` 與 `PUBLIC_URL`（Caddy 會自動向 Let's Encrypt 申請憑證）。
- 於 [Google Cloud Console](https://console.cloud.google.com) 建立 OAuth Client，將 Authorized redirect URI 設為 `https://<your-domain>/api/auth/callback/google`。
- （選用）於 [Google AI Studio](https://aistudio.google.com/apikey) 取得免費 `GEMINI_API_KEY` 以啟用收據 OCR 辨識。

### 2. 啟動服務與初始化資料庫

```bash
docker compose up -d --build
docker compose exec app npx prisma migrate deploy
```

### 3. 驗證健康狀態

```bash
curl -sS https://<your-domain>/api/health
# 預期回應：{"ok":true,"db":"up"}
```

---

## 環境變數說明 · Environment Variables

| 變數名稱 | 必填 | 預設值 | 說明 |
|---|---|---|---|
| `DATABASE_URL` | 是 | — | PostgreSQL 連線字串（Compose 自動組合） |
| `AUTH_SECRET` | 是 | — | Auth.js JWT 簽章密鑰（至少 16 字元） |
| `PUBLIC_HOST` / `PUBLIC_URL` | 是（正式） | — | 對外網域與完整 URL（例 `https://ap.example.com`） |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 條件 | — | Google OAuth 憑證（`DEMO_AUTH_ENABLED=false` 時必填） |
| `DEMO_AUTH_ENABLED` | 否 | `false` | 免 OAuth 體驗模式（僅限本機評估） |
| `MINIO_ENDPOINT` / `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` | 條件 | — | S3 相容物件儲存（收據圖片與附件用） |
| `GEMINI_API_KEY` | 否 | — | 填入後啟用「拍照／上傳收據辨識」 |
| `EXTRACTOR_MODEL` | 否 | `gemini-3.5-flash-lite` | Gemini 模型名稱；另可填 `gemini-flash-latest`。已停用的舊名稱會自動換成預設值 |
| `GEMINI_BUDGET_ENABLED` | 否 | `true` | Gemini 呼叫緊急總開關 |
| `GEMINI_GLOBAL_RPM_LIMIT` | 否 | `8` | 全站每分鐘上限 |
| `GEMINI_GLOBAL_DAILY_LIMIT` | 否 | `200` | 全站每日呼叫上限 |
| `GEMINI_GLOBAL_MONTHLY_LIMIT` | 否 | `3000` | 全站每月呼叫上限 |
| `OCR_DAILY_LIMIT_PER_USER` | 否 | `20` | 單一帳號每日辨識上限 |
| `DRIVE_SYNC_ENABLED` | 否 | `false` | 是否啟用 Google Drive 排程同步（需同時設 `CRON_SECRET`） |

---

## 技術架構與安全性 · Architecture & Security

```text
Browser / Mobile
      │  HTTPS (Caddy auto-TLS + security headers)
      ▼
Next.js 15 App Router (TypeScript + Tailwind CSS + TanStack Query + Recharts)
  ├── Auth.js v5 (JWT session, Google OAuth / optional Demo provider)
  ├── Scoped Prisma ORM (strict per-tenant userId isolation on every query)
  ├── Rate Limiter & 7-Layer Gemini Budget Guard (atomic Postgres counters)
  ├── Sharp Image Pipeline (concurrency-limited p-limit(2) + magic-byte validation)
  └── Services:
        ├── PostgreSQL 16 (decimal arithmetic, CHECK constraints, immutable audit triggers)
        ├── MinIO / S3 (receipt originals & thumbnails)
        └── Gemini Vision API (optional, budget-gated)
```

### 多租戶與資料完整性設計
- **租戶隔離**：所有業務 API 均透過 `createScopedPrisma(userId)` 強制注入 `userId` 過濾條件。
- **SQL 聚合效能**：儀表板統計與應付帳款清單均由 PostgreSQL 直接聚合與未付優先查詢，避免大量歷史資料載入 Node 記憶體。
- **API 限流**：針對收據上傳、統編查詢、建單、供應商新增、付款與附件下載均設有每帳號請求頻率限制。

---

## 本機開發與測試金字塔 · Development & Testing

需求：Node.js 20+、Docker（整合測試與 E2E 使用 Testcontainers 自動啟動暫時 PostgreSQL）。

```bash
# 1. 啟動開發用 PostgreSQL 與 MinIO
docker compose -f docker-compose.dev.yml up -d

# 2. 安裝相依套件並初始化資料庫
npm install
cp .env.example .env   # 填入 AUTH_SECRET 並可設 DEMO_AUTH_ENABLED=true
npx prisma migrate dev
npm run dev
```

### 測試指令

```bash
npm run typecheck          # TypeScript 靜態型別檢查
npm run test:coverage      # Vitest 單元測試與覆蓋率（門檻 80%）
npm run test:integration   # 真實 PostgreSQL 整合測試（含併發原子預扣與 CHECK 約束）
npm run test:e2e           # Playwright 端對端瀏覽器測試
npx tsx scripts/calc-cross-check.ts  # 進貨金額與稅額交叉驗證
```

---

## 獨立開源套件 · `packages/tw-einvoice-vision`

本專案將台灣電子發票辨識與統編驗證抽離為獨立子套件 [`packages/tw-einvoice-vision`](packages/tw-einvoice-vision)，採寬鬆的 **MIT License** 授權，可直接整合至其他 Node.js / TypeScript 專案：
- 支援台灣二聯式／三聯式電子發票證明聯與一般收據辨識（抗幻覺 prompt + Zod schema 驗證）
- 內建台灣 8 碼統一編號加權校驗（含 2023 年財政部新制第 7 碼為 7 之規則）與經濟部商工登記查詢

---

## 相關文件 · Documentation

- [架構說明](docs/ARCHITECTURE.md)
- [API 參考](docs/API.md)
- [使用指南](docs/USER_GUIDE.md)
- [維運手冊](docs/RUNBOOK.md) & [備份還原](docs/RESTORE.md)
- [貢獻指南](CONTRIBUTING.md)
- [安全回報政策](SECURITY.md)

---

## 授權條款 · License

- 主專案採用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 授權。
- 子套件 [`packages/tw-einvoice-vision`](packages/tw-einvoice-vision/LICENSE) 採用 **MIT License** 授權。
