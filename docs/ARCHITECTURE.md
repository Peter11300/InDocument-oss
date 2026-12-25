# 系統架構

## 高層架構

```
┌──────────────────────────────────────────────────────────┐
│  使用者瀏覽器（台灣）              用戶手機相機 / 拍照    │
└────────┬───────────────────────────────┬─────────────────┘
         │ HTTPS                         │ Drive App 上傳
         ↓                               ↓
┌──────────────────┐                ┌──────────────────────┐
│  Cloudflare       │                │  Google Drive (US)   │
│  CDN + DDoS + TLS │                │  user 指定資料夾     │
└────────┬──────────┘                └────────┬─────────────┘
         │ HTTPS                              │ files.list API
         ↓                                    │ (cron 5 min poll)
┌──────────────────────────────────────────────────────────┐
│  VPS（your-domain.example / <VPS_IP>）         │
│  Ubuntu 24.04 / 4 vCPU / 8 GB RAM / 200 GB SSD           │
│                                                          │
│   Caddy 2:80+443 ──→ Next.js 15 :3000                    │
│                          │                               │
│                          ├── PG 16  (5432 internal)      │
│                          ├── MinIO  (9000 internal)      │
│                          └── Cron   (sidecar; X-Cron-    │
│                                      Secret → /api/cron) │
│                                                          │
│   docker compose 統一編排（5 容器）                      │
│   /opt/indocument/                                              │
│     ├── docker-compose.yml                               │
│     ├── Caddyfile                                        │
│     ├── .env              (chmod 600，啟動時 Zod 驗證)   │
│     ├── data/postgres/    (volume)                       │
│     ├── data/minio/       (volume)                       │
│     └── backups/          (deploy.sh 自動 pg_dump)       │
└─────┬────────────────────────────────────────────────────┘
      │ HTTPS (Drive API、Gemini API)
      ↓
┌──────────────────────────────────────────────────────────┐
│  Google APIs (US)                                        │
│  - Drive：files.list / copy（觸發 OCR）/ delete         │
│  - Gemini 3.5 Flash-Lite：純文字結構化（不送原圖）      │
└──────────────────────────────────────────────────────────┘
```

## 技術棧

| 層 | 工具 | 為什麼 |
|---|---|---|
| 前端 / 後端 | Next.js 15 (App Router) + TypeScript + React 19 | 全棧、SSR、Server Component |
| 資料庫 | PostgreSQL 16 + Prisma ORM | Decimal 精度、強型別 migration |
| 認證 | Auth.js v5 + Google OAuth + JWT session | middleware Edge Runtime 相容 |
| 儲存 | MinIO（S3 相容）+ AWS SDK | 自架，未來可平滑切 R2 |
| 反向代理 | Caddy 2 | local_certs + tls internal（搭配 Cloudflare Full SSL） |
| 部署 | Docker Compose | 一鍵啟動 5 個 service |
| UI | Tailwind CSS + design tokens（CSS 變數）+ 自製 ui/* primitives | 不依賴 shadcn CLI；亮 / 暗雙主題 |
| 字體 | Manrope + Noto Sans TC（中文 fallback）+ Instrument Serif（editorial）+ JetBrains Mono（金額/單號） | 拉丁字現代感、中文清晰、金額對齊 |
| 圖表 | Recharts | 儀表板柱狀 / 圓餅 / 折線 |
| 表格 | 原生 table + 自製 SortHeader / useSortFilter | TanStack Table 對 MVP 過重 |
| 計算 | decimal.js | 避免 JS 浮點誤差 |
| 驗證 | Zod | API boundary 驗證 |
| 測試 | Vitest + Testcontainers + Playwright | 單元 / 整合 / E2E 三層金字塔 |
| OCR | Google Drive 內建 OCR + Gemini 3.5 Flash-Lite（fallback） / Gemini 3.5 Flash-Lite Vision（v1.3 電子發票主路線） | 電子發票直讀紙面欄位；非電子發票走文字 OCR |

## 目錄結構

```
src/
├── app/                         Next.js App Router
│   ├── (app)/                   登入後的應用區（自動跳 /login）
│   │   ├── layout.tsx           App layout + Nav (含 draftCount badge) + Providers + Mobile tab bar + Tweaks
│   │   ├── dashboard/           儀表板（KPI + 圖表）(+ loading.tsx)
│   │   ├── payables/            應付帳款看板（核心賣點）(+ loading.tsx)
│   │   ├── purchase-orders/
│   │   │   ├── page.tsx         進貨單列表（含「待確認」tab，PENDING_REVIEW 與 CONFIRMED 都顯示）(+ loading.tsx)
│   │   │   ├── new/             新增進貨單
│   │   │   └── [id]/
│   │   │       ├── page.tsx     詳細頁
│   │   │       └── edit/        編輯頁
│   │   ├── suppliers/           供應商管理 (+ loading.tsx)
│   │   ├── inbox/drafts/        ⭐ v1.1：Drive 自動建檔 review queue
│   │   ├── settings/drive/      ⭐ v1.1：Drive OAuth 設定
│   │   └── logs/                ⭐ v1.1：操作紀錄頁 (+ loading.tsx)
│   ├── api/
│   │   ├── auth/[...nextauth]/  Auth.js callback；events.signIn 寫 USER_LOGIN audit
│   │   ├── health/              UptimeRobot 健康檢查（公開）
│   │   ├── dashboard/           儀表板資料
│   │   ├── payables/            應付帳款（4 種 view）
│   │   ├── purchase-orders/
│   │   │   ├── route.ts         GET 列表（含 PENDING_REVIEW + CONFIRMED + DRAFT，排 voided + discardedAt） / POST 新建（寫 PURCHASE_ORDER_CREATED）
│   │   │   ├── [id]/route.ts    GET 詳細 / PATCH 修改（寫 PURCHASE_ORDER_UPDATED）
│   │   │   └── [id]/void/       POST 作廢（寫 PURCHASE_ORDER_VOIDED + PAYMENT_DELETED）
│   │   ├── payments/
│   │   │   ├── route.ts         POST 新增（含 idempotency；寫 PAYMENT_CREATED）
│   │   │   ├── [id]/route.ts    DELETE 刪除（回沖 paidAmount；寫 PAYMENT_DELETED）
│   │   │   └── batch/           POST 批次過帳
│   │   ├── suppliers/
│   │   │   ├── route.ts         GET 列表 / POST 新增（寫 SUPPLIER_CREATED）
│   │   │   └── [id]/route.ts    GET / PATCH（寫 SUPPLIER_UPDATED）/ DELETE（寫 SUPPLIER_DELETED）
│   │   ├── attachments/[id]/download/    附件 stream proxy
│   │   ├── drive/                ⭐ v1.1
│   │   │   ├── connect/          POST：bootstrap user 收據 folder + ocrConsentAt
│   │   │   ├── disconnect/       POST：driveSyncEnabled=false（保留既有 DRAFT 與 folder）
│   │   │   └── sync-now/         POST：使用者手動觸發同步
│   │   ├── drafts/               ⭐ v1.1
│   │   │   ├── [id]/confirm/     POST：DRIVE_AUTO DRAFT → CONFIRMED
│   │   │   ├── [id]/discard/     POST：soft delete（discardedAt）；30 天後 hard delete + 清 MinIO
│   │   │   └── batch-confirm/    POST：一次確認 ≤ 50 筆
│   │   ├── cron/drive-sync/      ⭐ v1.1：cron 容器每 5 min 戳；X-Cron-Secret 認證
│   │   └── e2e-only/             E2E test helpers（production 自動 disabled）
│   ├── login/page.tsx           Google 登入（v1.1 改版：居中卡片 + brand logo mark）
│   ├── layout.tsx               Root HTML（含 ThemeScript pre-hydration）
│   └── page.tsx                 / → /dashboard
│
├── components/
│   ├── ui/                      原生 primitives
│   │   ├── button / card / input / select / dialog (role="dialog" + aria)
│   │   ├── icon.tsx             ⭐ v1.1：Lucide-style icon library
│   │   ├── topbar.tsx           ⭐ v1.1：sticky page header + theme toggle
│   │   ├── badge.tsx            ⭐ v1.1：tone-based pill badge
│   │   ├── sortable-table.tsx   ⭐ v1.1：SortHeader + useSortFilter helper
│   │   ├── skeleton.tsx         ⭐ v1.1：animate-pulse on bg-surface-2
│   │   └── toast.tsx            tone-based toast，token 化
│   ├── po/                      進貨單共用組件
│   │   ├── types.ts             PoItemRow / PoPaymentRow / PoSupplierLite
│   │   ├── basic-info-card.tsx  供應商 / 日期 / 稅 / 備註
│   │   ├── items-table.tsx      進貨明細 + 自動算總額
│   │   ├── payment-records-card.tsx 付款記錄
│   │   ├── confirm-draft-button.tsx 一鍵草稿轉正
│   │   └── supplier-combobox.tsx 廠商輸入框（最近使用優先）
│   ├── nav.tsx                  左側導覽（7 items：儀表板 / 應付帳款 / 待確認 / 進貨單 / 供應商 / 操作紀錄 / 設定 + draftCount badge）
│   ├── mobile-tab-bar.tsx       ⭐ v1.1：手機底部 tab bar（5 items + safe-area inset）
│   ├── tweaks-panel.tsx         ⭐ v1.1：執行階段切 light/dark + 字級 0.9–1.2×（v1.2 移除使用者自選主色 UI，主色由 globals.css 統一為 copper #b6612b）
│   ├── theme-provider.tsx       ⭐ v1.1：theme + fontScale state（localStorage；v1.2 移除 brand state）
│   ├── theme-script.tsx         ⭐ v1.1：pre-hydration <script>，避免亮 / 暗閃爍
│   ├── providers.tsx            SessionProvider + QueryClientProvider + ThemeProvider + ToastProvider
│   ├── dashboard-view.tsx       儀表板視圖（KPI + 圖表，token 化 recharts 顏色）
│   ├── payable-dashboard.tsx    應付帳款看板（KPI + filter chips + brand-soft 批次 bar）
│   ├── purchase-orders-view.tsx ⭐ v1.1：列表 + tabs (待確認/草稿/正式/全部) + sortable + searchable
│   ├── new-purchase-order-form.tsx
│   ├── edit-purchase-order-form.tsx
│   ├── payment-modal.tsx        部分付款 modal（v1.1：tile picker for method）
│   ├── post-payment-modal.tsx   過帳 modal（單筆 / 批次共用；v1.1：tile picker）
│   ├── suppliers-view.tsx       供應商管理頁（v1.1：sortable + searchable + Add 移到搜尋列）
│   └── logs-view.tsx            ⭐ v1.1：操作紀錄表（9 actions + filter chips）
│
├── lib/
│   ├── auth.ts                  Auth.js（含 PrismaAdapter + events.signIn 寫 USER_LOGIN audit）
│   ├── auth.config.ts           Edge-safe 設定（middleware 用 / 不含 Prisma）
│   ├── prisma.ts                Prisma singleton
│   ├── scoped-prisma.ts         多租戶隔離 wrapper
│   ├── audit-log.ts             writeAuditLog() helper（entityType: Payment | PurchaseOrder | Supplier | User）
│   ├── payable.ts               到期日 / 帳齡 / 付款狀態
│   ├── storage-minio.ts         MinIO 上傳 / 下載
│   ├── utils.ts                 cn() className helper
│   ├── api/
│   │   ├── response.ts          ok / err / notFound / unauthorized / ApiError
│   │   └── with-auth.ts         withAuth() handler wrapper
│   ├── i18n/zh-TW.ts            字串字典 + formatTWD / formatDate
│   ├── po/                      進貨單共用 server-side helpers（auto-due-date / order-number / supplier-resolver / serialize / totals / payment-methods / audit-renderer）
│   ├── drive/                   ⭐ v1.1：Drive sync pipeline
│   │   ├── oauth-client.ts      OAuth2 client（refresh token + invalidate detect）
│   │   ├── folder-bootstrap.ts  建/取得「InDocument 收據」folder
│   │   ├── list-folder-images.ts 列出資料夾全部圖檔（不看時間）
│   │   ├── download-file.ts     files.copy → Doc → 取 plain text → files.delete
│   │   ├── drive-ocr.ts         整合 Drive OCR + Gemini 結構化純文字
│   │   └── sync.ts              整套 pipeline（per-user）
│   ├── extract/                 ⭐ v1.1：影像 / 文字前置處理
│   ├── schemas/                 Zod schemas（purchase-order / payment / payables / supplier）
│   └── __tests__/               33 測試檔 / 317 測試
└── middleware.ts                Auth.js Edge middleware
```

## 資料模型

```
User (Auth.js 標準 + 業務欄位)
 ├── Account / Session / VerificationToken (Auth.js)
 ├── driveFolderId / driveFolderName / driveSyncEnabled / driveAuthInvalid       ⭐ v1.1
 ├── driveLastSyncAt / ocrConsentAt（個資法 §8 同意時間）                          ⭐ v1.1
 ├── Supplier (供應商主檔，含 paymentTermType 預設值)
 │    └── PurchaseOrder (進貨單)
 │         │    ├── paymentTermType (nullable，本單覆寫；null = 沿用廠商)
 │         │    ├── paymentTermDays (nullable)
 │         │    ├── sourceType: MANUAL | EINVOICE | OCR | DRIVE_AUTO              ⭐ v1.1
 │         │    ├── discardedAt (DRIVE_AUTO 草稿 review 後可 soft delete)         ⭐ v1.1
 │         │    ├── driveFileId / ocrConfidence / ocrRawText                       ⭐ v1.1
 │         │    ├── clientRequestId / clientRequestHash (新增表單防重送；其他來源是 null)
 │         │    ├── CHECK (paidAmount >= 0)
 │         │    └── CHECK (paidAmount <= total)
 │         ├── PurchaseItem (明細，含品號)
 │         ├── Payment (付款記錄，clientRequestId idempotency)
 │         └── Attachment (收據圖)
 ├── DriveFile (Drive 同步紀錄；fileHash + status: processed/failed/duplicate/skipped；failed 每輪 cron 自動重試) ⭐ v1.1
 ├── KnownMerchant (商家緩存：taxId → name + paymentTermType；只存通過 checksum 的合法統編)  ⭐ v1.3
 └── AuditLog (審計記錄，DB trigger 確保 immutable；entityType: Payment | PurchaseOrder | Supplier | User)
```

完整 schema 見 `prisma/schema.prisma`。

### 關鍵 migration 時序

| Migration | 重點 |
|---|---|
| `20260430121835_init` | 初始 schema |
| `20260430121900_audit_log_immutable` | AuditLog DB trigger 阻止 UPDATE/DELETE |
| `20260503045324_add_item_code` | PurchaseItem.itemCode |
| `20260503053539_add_po_updated_audit` | PURCHASE_ORDER_UPDATED action |
| `20260503062423_add_tax_rate_to_po` | taxRate / taxIncluded 快照 |
| `20260505000000_add_po_payment_term_snapshot` | paymentTermType / Days 快照欄位 + 從 supplier 一次性回填 |
| `20260505010000_add_paid_amount_check` | DB 層 CHECK constraint |
| `20260506000000_audit_actions_supplier_login` | ⭐ AuditAction 加 5 個值（PO_CREATED + Supplier CRUD + USER_LOGIN） |
| `20260506050000_add_drive_sync` | ⭐ User 6 欄 + PO 4 欄 + DriveFile 表 + DRIVE_AUTO enum |
| `20260510120000_add_einvoice_fields_and_known_merchants` | ⭐ PO 5 欄（invoiceNumber unique / invoiceDate / invoiceRandomCode / extractionMethod / confidenceLevel）+ Supplier.taxId unique + KnownMerchant 表 |
| `20261225000000_purchase_order_client_request` | PO.clientRequestId / clientRequestHash + 同帳號內 unique（新增表單防重送） |

## 多租戶隔離（關鍵設計）

放棄 Supabase RLS，改在應用層強制：

1. **`scoped-prisma.ts` 用 Prisma Client Extensions** 自動把 `where: { userId }` 注入受保護 model 的所有 query
2. **`SCOPED_MODELS` 白名單**：`supplier / purchaseOrder / payment / attachment / auditLog / driveFile`
3. **`RELATION_SCOPED_MODELS`**：`purchaseItem` 透過 `purchaseOrder.userId` 自動注入 relation filter
4. **不可繞過**：API route 必須用 `createScopedPrisma(userId)`，禁止 `import { prisma }`（ESLint 強制）
5. **攻擊者偽造 userId 會被覆寫**：`{ where: { userId: 'attacker' } }` → extension overwrite → 自動換成 ctx.userId
6. **404 not 403**：找不到資源一律回 404，避免「ID 是否存在」側通道洩漏
7. **`findUnique` 在受保護 model 直接拋錯**：強制改用 `findFirst({ id, userId })` 避免 unique input 繞過 scope

> Drive sync cron 沒有 user session，使用裸 `unsafePrisma`，但每次操作都明確帶 `userId` 過濾——架構上是「per-user batched cron」而不是「跨租戶查詢」。

## 關鍵流程

### 新增進貨單
1. 表單 POST `/api/purchase-orders`
2. Server: `resolveOrCreateSupplier`（既有則用，沒有則建）
3. Server: 重算金額（不信任 client 數字）
4. Server: 0 元擋下（草稿不擋）
5. Server: `nextOrderNumber` 算出 P-YYYYMMDD-NNN
6. Transaction: 建 PO + items + 初始付款 + 更新 paidAmount + 寫 `PURCHASE_ORDER_CREATED` audit

### 修改進貨單
1. PATCH `/api/purchase-orders/[id]`
2. CONFIRMED 狀態：只允許 notes / dueDate / invoiceNumber / paymentTerm 覆寫
3. DRAFT 狀態：所有欄位可改，含可一併 `confirmDraft: true` 升級為 CONFIRMED
4. Transaction: update + writeAuditLog（before/after diff）

### 過帳（批次或單筆）— 並發保護
1. POST `/api/payments/batch`，items: [{purchaseOrderId, clientRequestId}]
2. Transaction 內每筆 PO 用 `SELECT ... FOR UPDATE` 鎖列
3. Lock 後 re-validate：未作廢、未付清、newPaidAmount ≤ total
4. 建 Payment（idempotent by clientRequestId）+ 更新 paidAmount + writeAuditLog
5. 任一筆失敗整批 rollback；違反 CHECK constraint 也會被 DB 擋下

### PO 作廢 — 處理既有 Payment
1. POST `/api/purchase-orders/[id]/void`
2. 若有 Payment：要求 `confirmDeletePayments=true` 二次確認，否則回 409 `HAS_PAYMENTS`
3. Transaction：每筆 Payment delete + 寫 PAYMENT_DELETED audit + paidAmount 歸零
4. 寫 PURCHASE_ORDER_VOIDED audit（diff 含原 paidAmount + paymentCount）

### 應付帳款看板資料流
1. Server Component 撈所有 CONFIRMED + 未作廢 PO（take 2000 安全上限）
2. 每張 PO 用 `calculatePaymentStatus` 算狀態（PAID / PARTIAL / OVERDUE / ...）
3. Server Component → `loading.tsx` skeleton 在高 RTT 環境下不空白
4. Client Component 預設依 dueDate 排序，可切換多欄位（SortHeader + useSortFilter）
5. 套用 filter chips（未付清 / 已逾期 / 部分已付 / 已付清 / 全部）
6. checkbox 批次選 → brand-soft 批次 action bar → PostPaymentModal → POST batch（智慧推斷付款方式）

### 彈性付款條件
1. 廠商主檔有 `paymentTermType` 預設值
2. 建單時可單筆覆寫：選「現金 / 月結 N 天 / EOM+N / 自訂」
3. 覆寫值與廠商不同時 UI 警告色提示「⚠ 與廠商預設不同」
4. PO 寫入 `paymentTermType` / `paymentTermDays` 快照（合規 + 可回溯）
5. 付款 modal 依 PO 條件智慧推斷預設付款方式（CASH→現金、NET_DAYS→銀行轉帳、EOM_NET_DAYS→月結支票）
6. AuditLog 記錄條件變更

### Google Drive 自動辨識 ⭐ v1.1（v1.3 改造為 Vision-first）
1. **連結**：user 在 `/settings/drive` 點「連結」→ OAuth (`drive.file` + `drive.readonly` scopes) → server 寫 `driveSyncEnabled=true` + `ocrConsentAt`
2. **Folder bootstrap**：呼叫 `folder-bootstrap.ts` 建/取得「InDocument 收據」folder，記到 `User.driveFolderId`
3. **拍照**：user 用 Drive App / 桌面 Drive 把照片丟進該 folder
4. **Cron 觸發**：cron 容器每 5 min `POST /api/cron/drive-sync`（帶 `X-Cron-Secret`）
5. **List**：`list-folder-images.ts` 列出資料夾全部圖檔，扣掉 `DriveFile` 已有紀錄的，新的先處理。`driveLastSyncAt` 只供顯示與排程排序，不當進度：修改時間不是放進資料夾的時間，用它過濾會永遠漏掉照片
6. **下載 + MinIO**：`downloadFile` 拉原檔（HEIC 先由 `image/heic.ts` 轉 JPEG），`preprocessImage` 壓 ≤2MB，存進 MinIO（fileHash dedup）
7. **🆕 Vision 優先（v1.3）**：`preprocessForVision` 縮到 ≤1536px → `tryVisionExtract` 餵 Gemini 3.5 Flash-Lite Vision；prompt 強制反幻想（`fieldsActuallyVisible` 稽核陣列、禁止 pixel-decode QR）；五分類 documentType；server-side validators 跑統編 checksum + 金額對拍 + 發票號碼格式 → `confidenceLevel` 'high' / 'medium' / 'low'
8. **Vision fallback 路線**：documentType=UNREADABLE/OTHER、無發票號碼、發票號碼格式錯 → fall back 到原 v1.1 path：`runDriveOcr`（Doc copy → 純文字 → delete）→ `extractStructured`（Gemini text-only）→ 入庫
9. **入庫**：transaction 內建立 `DRIVE_AUTO` `PENDING_REVIEW` PurchaseOrder（含新欄位 `invoiceNumber` / `invoiceDate` / `invoiceRandomCode` / `extractionMethod` / `confidenceLevel`）+ items + DriveFile log
10. **🆕 Supplier resolution 優先順序（v1.3）**：(a) `Supplier.taxId` 精確 match（需通過統編 checksum） → (b) fuzzy name match → (c) 自動建新 Supplier（taxId 一起寫入，若合法）
11. **🆕 KnownMerchant 緩存（v1.3 / Phase 2B）**：transaction 後 best-effort `upsertKnownMerchant`（只在 sellerTaxId 通過 checksum 才寫），累積商家 → 付款條件偏好供未來 supplier auto-fill
9. **Review**：user 進 `/inbox/drafts` 看待確認清單，一鍵 confirm / batch confirm / discard
10. **Soft delete**：discard 寫 `discardedAt`，30 天後 hard delete + 清 MinIO（後續 cron）
11. **手動 sync**：user 在 `/settings/drive` 點「立即同步」→ `POST /api/drive/sync-now`（不等 5 min cron）
12. **錯誤偵測**：Drive 呼叫一律走 `withDriveAuth`，授權失效時寫 `driveAuthInvalid=true`，每一頁上方提示重新連結；重新登入後自動接續
13. **永不放棄重試**：cron 自動撈出 `DriveFile.status='failed'`（以及中斷在 `processing` 的），間隔從 15 分鐘逐次拉長、最長一天一次；驗證檔案還在 Drive（已刪除的標成 `skipped`）、與新檔合併去重後一起重試；失敗原因存 `errorCode` + `rawResponse` 供 debug

> Drive 端暫時 Doc 處理完即被 `files.delete`，**圖片副本只留 InDocument MinIO（台灣 VPS）**。OCR 階段影像在 Google US 處理，結構化階段送 Gemini API（純文字、不送原圖）。詳見 `docs/PRIVACY.md`。

### 操作紀錄頁 ⭐ v1.1
1. Server Component 直接讀近 7 日 `AuditLog`（scoped to current user）
2. Client component 計算 4 張 KPI（今日 / 7 日總計 / 付款相關 / 進貨單變更）
3. 雙層 filter chips（action × user）+ 模糊搜尋（user / entityId / IP / UA）
4. 每列含時間（日期 + 時分秒分行）/ 使用者頭像 / action badge / entity / diff 摘要 / 來源（IP + UA）

## Design tokens 與主題系統 ⭐ v1.1

### Token 定義
- `globals.css` 用 CSS 變數定義雙主題：`:root`（亮）/ `[data-theme='dark']`（暗）
- 變數家族：surface（bg / surface / surface-2 / border / divider）、text（text / text-2 / text-3 / text-muted）、brand（brand / brand-hover / brand-soft / brand-soft-text / brand-ring）、status（danger / warning / success / info），全都有 `*-soft` 變體
- 字體：`--font-base` Manrope→Noto Sans TC fallback、`--font-serif` Instrument Serif、`--font-mono` JetBrains Mono；字級 `--fs-xs` 13 / `--fs-sm` 15 / `--fs-md` 17 / `--fs-lg` 19 / `--fs-xl` 24 / `--fs-2xl` 32（50+ 老闆字級偏大）
- 圓角 `--r-sm` 6 / `--r-md` 10 / `--r-lg` 14；陰影 sm / md / lg

### Tailwind 整合
- `tailwind.config.ts` 把 token 全部 map 到 utility：`bg-bg`、`text-text-2`、`border-border-strong`、`bg-brand-soft`、`text-brand-soft-text` 等等
- 既有 Tailwind 類別仍可用，新代碼優先用 token 化版本

### Pre-hydration 套用
- `<head>` 內 `<ThemeScript />` 同步讀 `localStorage.indoc-theme` / `indoc-fs`，在 React hydration 前就 `setAttribute('data-theme', ...)`，避免亮 / 暗閃爍（v1.2 後不再讀 `indoc-brand`，主色由 globals.css 統一）
- `ThemeProvider` 包整個 app 提供 `useTheme()`，由 `TweaksPanel` 與 `TopBar` 使用

### Tweaks 面板
- 右下角浮動 ⌘ 按鈕，點開可調：light/dark、字級 0.9–1.2×
- 所有變更立即生效並寫 localStorage
- v1.2 起移除「主色調」選擇器，主色由 globals.css 統一為 copper `#b6612b`（搭配 Wedge/Anvil logo），不開放 user 覆寫

## 安全分層（從外到內）

1. **Cloudflare** — DDoS、WAF、TLS 邊緣終止
2. **Caddy** — HSTS / X-Content-Type-Options / X-Frame-Options / Referrer-Policy / Permissions-Policy headers
3. **middleware** — 頁面沒登入轉到 `/login`；`/api/*` 一律放行，由 `withAuth` 檢查
4. **withAuth** — route handler 統一 auth（未登入回 401 JSON，不 redirect）+ ApiError 攔截 + 多租戶 scope 注入
5. **scoped-prisma** — Prisma 層強制 `userId` 注入；PurchaseItem 透過 `purchaseOrder` relation 隔離
6. **transaction + SELECT FOR UPDATE** — 並發付款序列化避免 over-pay
7. **Decimal** — 金額計算無浮點誤差（含初始付款累加）
8. **Zod** — API 邊界驗證輸入長度、格式、enum；攻擊者偽造 userId 會被 scope 覆寫
9. **PostgreSQL CHECK** — `paidAmount >= 0 AND paidAmount <= total` DB 層 invariant
10. **AuditLog + DB trigger** — UPDATE/DELETE 會 raise exception；v1.1 擴及 supplier CRUD 與 user login
11. **env.ts** — 啟動時 Zod 驗證 12 個必填 env，production 缺項拋錯
12. **serverError 不外洩** — production 固定回「伺服器錯誤」，不洩漏 Prisma SQL/欄位細節
13. **附件下載**：縮圖 stream / 原圖 presigned URL 300 秒
14. **Idempotency**：Payment 與 PurchaseOrder 的 clientRequestId 在同一帳號內 unique，擋連按與斷線重送造成的重複記帳、重複建單
15. **ESLint** — 禁用 `prisma.$queryRawUnsafe`、禁止 API route 之外 import 原始 prisma
16. **OAuth 最低權限** — Drive 用 `drive.file`（建/刪暫時 Doc）+ `drive.readonly`（cron 列/讀 user 上傳到收據資料夾的檔案）；後者為 Restricted scope，公開上線需 Google CASA Tier 2 審查
17. **OCR PII 遮罩** — Gemini prompt 指示 + server-side regex 兜底 + 入庫前再驗
18. **Cron 認證** — `/api/cron/drive-sync` 用 `X-Cron-Secret` header 認證
19. **Drive token invalidate detect** — 授權過期、被撤銷或權限沒勾齊時寫 `driveAuthInvalid=true`，每一頁上方引導重新連結
20. **OAuth scope 升級持久化** — Auth.js v5 + PrismaAdapter + JWT mode 下 `linkAccount` 只第一次呼叫；`events.signIn` 主動 upsert 新 refresh_token / scope，確保 scope 升級（如新增 drive.file）後 DB 同步更新
21. **狀態分流** — `DRAFT`（手動草稿）vs `PENDING_REVIEW`（OCR 自動建立）兩個獨立 enum 值，避免 review 流程跟手動編輯流程心理模型混淆；進貨單列表「待確認」tab 與 `/inbox/drafts` 雙入口，PENDING_REVIEW 在主列表也可見以利 cross-search
