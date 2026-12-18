# API 參考

統一回應格式：

- 成功：`{ ok: true, data: ... }`
- 失敗：`{ ok: false, error: { code, message, details? } }`

未登入訪問 `/api/*`（除 `/api/auth/*`、`/api/health`、`/api/cron/*`）→ middleware 直接回 401 `UNAUTHORIZED` JSON（不 redirect 到 /login，避免破壞 fetch）。

> v1（2026-05-05）新增 `ApiError` 類別：在 transaction 內可丟出，由 `withAuth` 攔截並轉成標準 `{ok:false}` 回應。攻擊者偽造 `userId` 在 query 中會被 scoped-prisma 自動覆寫。
> v1.1（2026-05-06）新增 Drive 自動 OCR 同步、Drafts review、Cron endpoint。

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

  // 本單付款條件覆寫（未傳則沿用廠商主檔）
  paymentTermType?: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM',
  paymentTermDays?: number       // 0..365
}
```

Errors：
- 400 `VALIDATION_ERROR`
- 400 `ZERO_TOTAL` — 非草稿且總額 ≤ 0
- 404 `SUPPLIER_NOT_FOUND`

### `GET /api/purchase-orders/[id]`

詳細頁資料（含 items / payments / attachments / supplier）。

### `PATCH /api/purchase-orders/[id]`

修改進貨單。寫 `PURCHASE_ORDER_UPDATED` AuditLog（diff 含 before / after）。

Body（所有欄位選填）：
```ts
{
  // CONFIRMED 也可改：
  notes?, dueDate?, invoiceNumber?,
  paymentTermType? | null,       // null 表示改回沿用廠商
  paymentTermDays? | null,

  // 以下只有 DRAFT 可改：
  supplierId? | supplierName?,
  orderDate?,
  taxRate?, taxIncluded?,
  items?: [...],
  confirmDraft?: boolean         // true = 同時把 DRAFT 升級為 CONFIRMED
}
```

Errors：
- 400 `VOIDED` — 已作廢
- 400 `IMMUTABLE_FIELD` — CONFIRMED 嘗試修改限制欄位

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

### `GET /api/suppliers`

按 name 排序。也可透過 PO 列表取得「最近使用」(`lastUsedAt`) 給 SupplierCombobox 用。

### `POST /api/suppliers`

新增。Body 同 Zod `createSupplierSchema`。寫 `SUPPLIER_CREATED` AuditLog。

### `GET /api/suppliers/[id]`

單筆。

### `PATCH /api/suppliers/[id]`

修改（所有欄位選填）。寫 `SUPPLIER_UPDATED` AuditLog（diff 含 before/after pickAuditableFields）。

### `DELETE /api/suppliers/[id]`

刪除。如有關聯進貨單，回 400 `IN_USE`。寫 `SUPPLIER_DELETED` AuditLog（diff 含 before snapshot）。

---

## Drafts（Drive 自動建檔 review queue）⭐ v1.1

### `POST /api/drafts/[id]/confirm`

把 `DRIVE_AUTO` 的 DRAFT PO 升級為 `CONFIRMED` 正式進貨單。寫 `PURCHASE_ORDER_UPDATED` AuditLog。

Errors：
- 404 `NOT_FOUND` — 不存在或不屬於本租戶
- 400 `NOT_DRAFT` — 已不是 DRAFT
- 400 `NOT_DRIVE_AUTO` — 不是 Drive 自動建檔（請走主編輯流）

### `POST /api/drafts/[id]/discard`

捨棄 DRIVE_AUTO DRAFT。寫 `discardedAt` soft delete，30 天後 cron hard delete + 清 MinIO 圖片副本。

### `POST /api/drafts/batch-confirm`

一次確認 ≤ 50 筆。

Body：
```ts
{ ids: string[] }   // 最多 50
```

任一筆失敗整批 rollback。

---

## Drive 自動 OCR 同步 ⭐ v1.1

### `POST /api/drive/connect`

啟用 user 的 Drive 自動同步。流程：
1. 用 user 的 Google OAuth refresh token 取得 access token
2. 建/取得「InDocument 收據」folder（`folder-bootstrap.ts`）
3. 寫 `User.driveSyncEnabled=true` + `driveFolderId` + `driveFolderName` + `ocrConsentAt = now`

Errors：
- 401 `OAUTH_INVALID` — refresh token 失效，引導重新登入

### `POST /api/drive/disconnect`

停用同步。`driveSyncEnabled=false`，**保留** folder + 既有 DRAFT PO（user 可繼續 review）。
若要完全清除，未來加 `/api/drive/purge` 或 Runbook 引導手動刪除。

### `POST /api/drive/sync-now`

使用者手動觸發同步，不等 5 min cron。Server 跑 `sync.ts` pipeline，回 `{ processed, ocrSucceeded, ocrFailed, draftsCreated }`。

---

## Cron（系統內部）⭐ v1.1

### `POST /api/cron/drive-sync`

cron 容器每 5 min 觸發。**不走 withAuth**（沒有 user session），改用 `X-Cron-Secret: ${CRON_SECRET}` header 認證。

Behavior：
1. 撈所有 `driveSyncEnabled=true AND driveAuthInvalid=false` 的 user
2. 對每位 user 跑 `sync.ts` pipeline（list → OCR → 結構化 → 入庫）
3. OAuth refresh 失敗者標 `driveAuthInvalid=true`
4. 失敗的 file 寫 `DriveFile { status: 'failed', errorCode, rawResponse }` 供 debug

Errors：
- 401 `UNAUTHORIZED` — `X-Cron-Secret` 不對

---

## 附件

### `GET /api/attachments/[id]/download?type=thumb|original`

- `thumb`：stream proxy（縮圖）
- `original`（預設）：302 redirect 到 MinIO presigned URL（300 秒過期）

⚠️ 上傳 API（`POST /api/attachments`）尚未實作（v1.2 plan）。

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
| `ZERO_TOTAL` | 400 | 進貨單總額 0（非草稿） |
| `VOIDED` | 400 | 嘗試修改已作廢進貨單 |
| `ALREADY_VOIDED` | 400 | 重複作廢 |
| `IMMUTABLE_FIELD` | 400 | CONFIRMED 狀態修改受限欄位 |
| `HAS_PAYMENTS` | 409 | 作廢時有付款記錄需確認（details 含 paymentCount） |
| `PO_VOIDED` | 400 | 對已作廢 PO 登記付款 |
| `OVERPAY` | 400 | 付款超過總額（details 含 total / paidAmount / attempted） |
| `SUPPLIER_NOT_FOUND` | 404 | 建單時 supplier 找不到 |
| `IN_USE` | 400 | 刪除供應商時有關聯進貨單 |
| `NOT_DRAFT` ⭐ | 400 | drafts confirm 時 PO 已不是 DRAFT |
| `NOT_DRIVE_AUTO` ⭐ | 400 | drafts confirm 時 PO 不是 DRIVE_AUTO 來源 |
| `OAUTH_INVALID` ⭐ | 401 | Drive refresh token 失效 |

---

## 回應 helper（給開發者參考）

`src/lib/api/response.ts` 提供：
- `ok(data, init?)`、`err(code, message, status?, details?)`、`notFound(msg?)`、`unauthorized()`、`fromZod(error)`、`serverError(e)`
- `ApiError` class — 在 transaction 內可丟出，由 `withAuth` wrapper 自動轉換
