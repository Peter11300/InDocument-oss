# API 參考

統一回應格式：

- 成功：`{ ok: true, data: ... }`
- 失敗：`{ ok: false, error: { code, message, details? } }`

未登入訪問 `/api/*` → 401 `UNAUTHORIZED` JSON（不 redirect 到 /login，避免破壞 fetch）。這道檢查在各路由的 `withAuth`，middleware 對 `/api/*` 一律放行；因此**新路由沒包 `withAuth` 就等於公開**。刻意不走登入的路由只有：`/api/auth/*`、`/api/health`、`/api/cron/*`（`X-Cron-Secret`）。

JSON 內容超過 2MB → 413 `BODY_TOO_LARGE`；上傳照片的兩支（`/api/receipts/upload`、`/api/drive/upload`）另有自己的上限。

> v1（2026-05-05）新增 `ApiError` 類別：在 transaction 內可丟出，由 `withAuth` 攔截並轉成標準 `{ok:false}` 回應。攻擊者偽造 `userId` 在 query 中會被 scoped-prisma 自動覆寫。
> v1.1（2026-05-06）新增 Drive 自動 OCR 同步、Drafts review、Cron endpoint。
> v1.0.1（2026-12-20）：草稿確認、捨棄改為條件式更新，錯誤碼有變動（見「Drafts」）。

---

## 公開端點

### `GET /api/health`

DB ping 健康檢查，給 UptimeRobot 用。

```
200  { ok: true, db: 'up' }
503  { ok: false, db: 'down', error: '...' }
```

### `GET|POST /api/auth/[...nextauth]`

Auth.js v5 catchall handler（Google OAuth）。
Production 必須在 Google Cloud Console 把 `https://your-domain.example/api/auth/callback/google` 加進 Authorized redirect URIs。

> v1.1：`events.signIn` 寫 `USER_LOGIN` AuditLog（best-effort，audit 失敗不擋登入）。

---

## 進貨單

### `GET /api/purchase-orders`

進貨單列表（不含已作廢、不含 `discardedAt`；含所有 status：DRAFT / PENDING_REVIEW / CONFIRMED）。

> v1.1：自動 OCR 建立的 DRAFT 屬於 `/inbox/drafts` review queue。
> v1.2 變更：主列表現在**包含** PENDING_REVIEW，並在進貨單列表新增「待確認」tab；user 同時透過 `/inbox/drafts` 與主列表 tab 兩個入口看待確認單據。

Query：
- `page` (default 1)
- `pageSize` (default 20, max 100)
- `supplierId?`
- `status?`：DRAFT / PENDING_REVIEW / CONFIRMED / CANCELLED

Response：
```ts
{
  items: Array<PurchaseOrder & {
    supplier: { name }
    paymentTermType: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM' | null
    paymentTermDays: number | null
  }>,
  page, pageSize, total
}
```

### `POST /api/purchase-orders`

新增進貨單。寫 `PURCHASE_ORDER_CREATED` AuditLog。

Body（部分欄位）：
```ts
{
  supplierId?: cuid,             // 與 supplierName 二選一
  supplierName?: string,         // 沒有就自動建（CASH 條件）
  orderDate: 'YYYY-MM-DD',
  dueDate?: 'YYYY-MM-DD',        // 沒給則依（覆寫或廠商）付款條件算
  invoiceNumber?: string,
  taxRate: '0' | '0.05',
  taxIncluded: boolean,
  items: [{ itemCode?, itemName, unit, quantity, unitPrice, notes? }],
  notes?: string,
  asDraft?: boolean,             // true = DRAFT；false = CONFIRMED
  initialPayments?: [{ amount, paidAt, paymentMethod?, notes?, clientRequestId }],
  clientRequestId?: string,      // 8～128 字，這份表單的編號；重送時用同一個

  // 本單付款條件覆寫（未傳則沿用廠商主檔）
  paymentTermType?: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM',
  paymentTermDays?: number       // 0..365
}
```

Errors：
- 400 `VALIDATION_ERROR`
- 400 `ZERO_TOTAL` — 非草稿且總額 ≤ 0
- 404 `SUPPLIER_NOT_FOUND`
- 409 `ALREADY_CREATED` — 同一個 `clientRequestId` 已經建過單，但這次的內容或 `asDraft` 不同，或那張已作廢；details 含 `{ id }`

同一個 `clientRequestId`、內容也一樣時回 200 與原本那張（帶 `idempotent: true`），不會多建。

### `GET /api/purchase-orders/[id]`

詳細頁資料（含 items / payments / attachments / supplier）。

### `PATCH /api/purchase-orders/[id]`

修改進貨單。寫 `PURCHASE_ORDER_UPDATED` AuditLog（diff 含 before / after）。

Body（所有欄位選填）：
```ts
{
  // CONFIRMED 也可改：
  notes?, dueDate?, invoiceNumber?,
  dueDateManual?: boolean,       // 到期日是否為手動設定；沒送時，改了 dueDate 就視為手動
  paymentTermType? | null,       // null 表示改回沿用廠商
  paymentTermDays? | null,

  // 以下只有 DRAFT / PENDING_REVIEW 可改：
  supplierId? | supplierName?,
  orderDate?,
  taxRate?, taxIncluded?,
  items?: [...],
  confirmDraft?: boolean         // true = 同時確認為 CONFIRMED
}
```

- `PENDING_REVIEW` 帶 `confirmDraft` 時，與下方 Drafts 的確認走同一套邏輯，在同一個 transaction 內；確認失敗，欄位修改也一起 rollback。
- `dueDateManual=false` 的單據，確認時會依付款條件重算到期日；`true` 則保留使用者設定的日期。

Errors：
- 400 `VOIDED` — 已作廢
- 400 `IMMUTABLE_FIELD` — CONFIRMED 嘗試修改限制欄位
- 409 `ALREADY_PROCESSED` — 讀取後、寫入前，單據剛被確認或捨棄，請重新整理
- 帶 `confirmDraft` 時，另有下方「確認草稿」的錯誤碼

### `POST /api/purchase-orders/[id]/void`

作廢進貨單。

Body：
```ts
{
  voidedReason: string,
  confirmDeletePayments?: boolean  // 若有 Payment 必須帶 true
}
```

寫入 `PURCHASE_ORDER_VOIDED` AuditLog。

Errors：
- 400 `ALREADY_VOIDED`
- 409 `HAS_PAYMENTS` — 有付款記錄但沒帶 `confirmDeletePayments=true`，details 含 `{ paymentCount, paidAmount }`

作廢成功後：
- 同步刪除所有 Payment（每筆寫 `PAYMENT_DELETED` audit）
- `paidAmount` 歸零
- Response 含 `deletedPayments` 計數

---

## 付款

### `POST /api/payments`

新增單筆付款（部分付款 modal 用）。寫 `PAYMENT_CREATED` AuditLog。

Body：
```ts
{
  purchaseOrderId: cuid,
  amount: '...',              // 字串，最多 2 位小數
  paidAt: 'YYYY-MM-DD',
  paymentMethod?: string,
  notes?: string,
  clientRequestId: string     // 前端 UUID，idempotency
}
```

Transaction 內用 `SELECT ... FOR UPDATE` 鎖 PO 列，re-validate 後寫入。並發兩個視窗同時付款不會 over-pay。
Idempotency：相同 `clientRequestId`（每個 user 內 unique）回原紀錄、不重複扣。

Errors：
- 404 `NOT_FOUND` — 進貨單不存在或不屬於本租戶
- 400 `PO_VOIDED`
- 400 `OVERPAY` — 超過總額（details 含 total / paidAmount / attempted）
- 400 `PO_NOT_CONFIRMED` — 進貨單還是草稿或待確認
- 409 `DUPLICATE` — 同一個 `clientRequestId` 已用在另一張進貨單

### `POST /api/payments/batch`

批次過帳（過帳 modal 用）。每筆寫 `PAYMENT_CREATED` AuditLog。

Body：
```ts
{
  paidAt: 'YYYY-MM-DD',
  paymentMethod?: string,
  items: [{ purchaseOrderId, clientRequestId }]   // max 50
}
```

Server 對每筆 PO `SELECT FOR UPDATE` 後建立「全額付款」（剩餘未付金額）。
任一筆失敗整批 rollback。

Errors：
- 404 `PARTIAL_NOT_FOUND` — 某筆 PO 不存在或不屬於本租戶（details 含 purchaseOrderId）
- 400 `PO_VOIDED`

### `DELETE /api/payments/[id]`

刪除付款記錄，自動回沖該 PO 的 `paidAmount`。寫入 `PAYMENT_DELETED` AuditLog。

---

## 應付帳款 / 儀表板

### `GET /api/payables?view=...`

四種 view（每個都有 take 2000 安全上限）：
- `due-list`（預設）：所有未付清的 PO + summary（已逾期 / 7 天內 / 未付總額），item 含 `paymentTermType`（給付款 modal 智慧推斷預設用）
- `monthly`：未來 6 個月應付分組
- `by-supplier`：依供應商加總
- `aging`：6 個帳齡 bucket

### `GET /api/dashboard`

儀表板一次性資料：
- KPI（本月進貨 / 本月單數 / 應付帳款 / 7 天內到期）
- `monthly`：6 個月趨勢
- `supplierPie`：本月 supplier ranking
- `priceTrend`：品項進價走勢
  - 自動挑本月金額最高品項，可帶 `?traceItem=` 指定（max 100 字 Zod 驗證）
- `upcoming`：即將到期 top 5

---

## 供應商

> v1.1：所有變動寫 AuditLog（best-effort，audit 失敗不擋業務動作）。Metadata 含 IP + UA。

### `GET /api/lookup/tax-id?taxId=XXXXXXXX`

以統一編號查經濟部商工登記，供供應商表單自動回填。查到回 `{ found: true, ... }`，查不到回 `{ found: false, taxId }`。結果快取 1 小時，限流 30 次／分。

### `GET /api/suppliers`

按 name 排序。也可透過 PO 列表取得「最近使用」(`lastUsedAt`) 給 SupplierCombobox 用。

### `POST /api/suppliers`

新增。Body 同 Zod `createSupplierSchema`。寫 `SUPPLIER_CREATED` AuditLog。

### `GET /api/suppliers/[id]`

單筆。

### `PATCH /api/suppliers/[id]`

修改（所有欄位選填）。寫 `SUPPLIER_UPDATED` AuditLog（diff 含 before/after；匯款帳號只留末 4 碼）。

### `DELETE /api/suppliers/[id]`

刪除。如有關聯進貨單，回 400 `IN_USE`。寫 `SUPPLIER_DELETED` AuditLog（diff 含 before snapshot）。

---

## 收據辨識

### `POST /api/receipts/upload`

直接上傳收據照片，AI 辨識後建立 `PENDING_REVIEW` 進貨單（`sourceType='OCR'`）。`multipart/form-data`，欄位 `file`（JPG / PNG / WebP / HEIC，≤ 10MB）。限流 15 次／分／人。

驗證、去重、辨識、建單都在 `src/lib/receipts/ingest.ts`。

201：
```ts
{ purchaseOrderId, orderNumber, confidenceLevel: 'high' | 'medium' | 'low', recognized: boolean, quotaRemaining: number }
```

辨識不出來時仍會建立低信任草稿（`recognized: false`），讓使用者對照原圖補填。到期日依供應商付款條件計算。

Errors：
- 400 `INVALID_BODY` / `NO_FILE` / `EMPTY_FILE`、413 `FILE_TOO_LARGE`、415 `UNSUPPORTED_MIME`（格式不支援，或圖片壞掉讀不出來）
- 409 `DUPLICATE_RECEIPT` — 同一張圖傳過了（details 含 `purchaseOrderId`）
- 409 `DUPLICATE_INVOICE` — 發票號碼已存在
- 429 `OCR_DAILY_QUOTA_EXCEEDED` / `OCR_QUOTA_EXCEEDED` / `RATE_LIMITED`
- 503 `OCR_NOT_CONFIGURED` — 系統沒有設定 `GEMINI_API_KEY`

---

## Drafts（待確認單據）⭐ v1.1

來源是系統自動建立的單據：`DRIVE_AUTO`、`OCR`（清單在 `src/lib/po/draft-sources.ts`）。

### `POST /api/drafts/[id]/confirm`

把 `PENDING_REVIEW` 單據確認為 `CONFIRMED`。伺服器端重算金額；使用者沒有手動設過到期日時，依「本單付款條件，沒有則用供應商條件」重算到期日。寫 `PURCHASE_ORDER_UPDATED` AuditLog。

Errors：
- 404 `NOT_FOUND` — 不存在或不屬於本租戶
- 400 `NOT_PENDING_REVIEW` — 不在待確認狀態
- 400 `ALREADY_DISCARDED` — 已被捨棄
- 400 `SUPPLIER_NOT_SET` — 供應商還是「（OCR 待確認廠商）」
- 409 `ALREADY_PROCESSED` — 同時被別的操作確認或捨棄

### `POST /api/drafts/[id]/discard`

捨棄系統自動建立的待確認單據（soft delete，寫 `discardedAt`）。與確認同時發生時，只會有一個成功。

Errors：404 `NOT_FOUND`、400 `NOT_DISCARDABLE`、400 `ALREADY_DISCARDED`、409 `ALREADY_PROCESSED`

> 30 天後 hard delete 並清 MinIO 尚未實作，見 `docs/TECH_DEBT.md`。

### `POST /api/drafts/batch-confirm`

一次確認 ≤ 50 筆。

Body：
```ts
{ ids: string[] }   // 最多 50
```

每筆各自確認，**不會**因為一筆失敗而整批 rollback：
```ts
{ total, confirmed, failed, results: [{ id, status: 'confirmed' | 'failed', total?, error? }] }
```
`error` 為 `NOT_FOUND_OR_NOT_PENDING`、`SUPPLIER_NOT_SET`、`ZERO_TOTAL`、`ALREADY_PROCESSED` 或 `INTERNAL_ERROR`。

---

## Drive 自動 OCR 同步 ⭐ v1.1

### `POST /api/drive/connect`

啟用 user 的 Drive 自動同步。流程：
1. 用 user 的 Google OAuth refresh token 取得 access token
2. 建/取得「InDocument 收據」folder（`folder-bootstrap.ts`）
3. 寫 `User.driveSyncEnabled=true` + `driveFolderId` + `driveFolderName` + `ocrConsentAt = now`

Errors：
- 403 `DRIVE_AUTH_INVALID` — 授權失效，引導重新登入
- 403 `DRIVE_NOT_CONNECTED` — 沒有可用的 Google 授權

### `POST /api/drive/disconnect`

停用同步。`driveSyncEnabled=false`，**保留** folder + 既有 DRAFT PO（user 可繼續 review）。
若要完全清除，未來加 `/api/drive/purge` 或 Runbook 引導手動刪除。

### `POST /api/drive/upload`

從網站把圖片上傳到使用者的「InDocument 收據」Drive 資料夾（`multipart/form-data`，欄位 `file`，≤ 10MB）。只上傳、不建單，由下一輪同步辨識。限流 20 次／分。

Errors：400 `DRIVE_NOT_CONNECTED` / `INVALID_BODY` / `NO_FILE`、401 `DRIVE_AUTH_INVALID`、413 `FILE_TOO_LARGE`、415 `UNSUPPORTED_MIME`

### `POST /api/drive/sync-now`

使用者手動觸發同步，不等 5 min cron。Server 跑 `sync.ts` pipeline，回 `{ processed, failed, skipped, durationMs }`；處理太久時先回 `{ timeout: true, message }`，背景繼續。

---

## Cron（系統內部）⭐ v1.1

### `POST /api/cron/drive-sync`

cron 容器每 5 min 觸發。**不走 withAuth**（沒有 user session），改用 `X-Cron-Secret: ${CRON_SECRET}` header 認證。

Behavior：
1. 撈所有 `driveSyncEnabled=true AND driveAuthInvalid=false` 的 user
2. 對每位 user 跑 `sync.ts` pipeline（list → OCR → 結構化 → 入庫）
3. 授權失效者標 `driveAuthInvalid=true`，計入回應的 `authInvalid`
4. 其他錯誤計入 `errors`，並寫 app log `[drive-sync] 同步失敗`
5. 失敗的 file 寫 `DriveFile { status: 'failed', errorCode, rawResponse }` 供 debug

Errors：
- 401 — `X-Cron-Secret` 不對

---

## 附件

### `GET /api/attachments/[id]/download?type=thumb|original`

- `thumb`：stream proxy（縮圖）
- `original`（預設）：302 redirect 到 MinIO presigned URL（300 秒過期）

⚠️ 替既有進貨單加附件的 API（`POST /api/attachments`）尚未實作；收據照片請走 `POST /api/receipts/upload`。

---

## AuditLog 動作

```ts
type AuditAction =
  // v1
  | 'PAYMENT_CREATED'
  | 'PAYMENT_DELETED'
  | 'PURCHASE_ORDER_VOIDED'
  | 'PURCHASE_ORDER_UPDATED'
  // v1.1 ⭐
  | 'PURCHASE_ORDER_CREATED'
  | 'SUPPLIER_CREATED'
  | 'SUPPLIER_UPDATED'
  | 'SUPPLIER_DELETED'
  | 'USER_LOGIN';

type AuditEntityType = 'Payment' | 'PurchaseOrder' | 'Supplier' | 'User';
```

Metadata 通常含 `ip` 與 `userAgent`（取自 `x-forwarded-for` / `x-real-ip` + `user-agent` header）。
DB 層有 trigger 強制 immutable，UPDATE / DELETE 會被拒絕。
查詢 UI：`/logs` 頁面（最近 7 日，scoped to current user）。

---

## 錯誤碼總表

| Code | HTTP | 意義 |
|---|---|---|
| `UNAUTHORIZED` | 401 | 未登入 |
| `VALIDATION_ERROR` | 400 | Zod 驗證失敗，details 含欄位錯誤 |
| `NOT_FOUND` | 404 | 資源不存在或不屬於本租戶（避免側通道洩漏） |
| `PARTIAL_NOT_FOUND` | 404 | 批次操作中某筆找不到 |
| `INTERNAL_ERROR` | 500 | 未預期錯誤；production 訊息固定，不外洩細節 |
| `ZERO_TOTAL` | 400 | 進貨單總額 0（建立正式單，或確認草稿時） |
| `TOTAL_BELOW_PAID` | 400 | 草稿總額改到比已付金額還低 |
| `DUPLICATE` | 409 | 名稱、統編等唯一值重複 |
| `VOIDED` | 400 | 嘗試修改已作廢進貨單 |
| `ALREADY_VOIDED` | 400 | 重複作廢 |
| `IMMUTABLE_FIELD` | 400 | CONFIRMED 狀態修改受限欄位 |
| `HAS_PAYMENTS` | 409 | 作廢時有付款記錄需確認（details 含 paymentCount） |
| `PO_VOIDED` | 400 | 對已作廢 PO 登記付款 |
| `OVERPAY` | 400 | 付款超過總額（details 含 total / paidAmount / attempted） |
| `SUPPLIER_NOT_FOUND` | 404 | 建單時 supplier 找不到 |
| `IN_USE` | 400 | 刪除供應商時有關聯進貨單 |
| `NOT_PENDING_REVIEW` | 400 | 確認時單據不在待確認狀態 |
| `ALREADY_DISCARDED` | 400 | 單據已被捨棄 |
| `NOT_DISCARDABLE` | 400 | 只能捨棄系統自動建立的待確認單據 |
| `SUPPLIER_NOT_SET` | 400 | 供應商還沒設定，不能確認 |
| `ALREADY_PROCESSED` | 409 | 同時被別的操作確認、捨棄或修改 |
| `DUPLICATE_RECEIPT` / `DUPLICATE_INVOICE` | 409 | 收據圖片／發票號碼重複 |
| `ALREADY_CREATED` | 409 | 同一份新增表單已經建過單，這次內容不同或那張已作廢 |
| `OCR_DAILY_QUOTA_EXCEEDED` / `OCR_QUOTA_EXCEEDED` | 429 | 個人每日／全站辨識額度用完 |
| `RATE_LIMITED` | 429 | 操作太頻繁 |
| `DRIVE_AUTH_INVALID` ⭐ | 403（`/api/drive/upload` 為 401） | Drive 授權失效，需重新連結 |
| `DRIVE_NOT_CONNECTED` ⭐ | 403（`/api/drive/upload` 為 400） | 尚未連結 Google Drive |

---

## 回應 helper（給開發者參考）

`src/lib/api/response.ts` 提供：
- `ok(data, init?)`、`err(code, message, status?, details?)`、`notFound(msg?)`、`unauthorized()`、`fromZod(error)`、`serverError(e)`
- `ApiError` class — 在 transaction 內可丟出，由 `withAuth` wrapper 自動轉換
