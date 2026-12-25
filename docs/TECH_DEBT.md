# 技術債清單

紀錄已知但 MVP 階段刻意未處理的項目，避免被遺忘。

## ✅ v1.1（2026-05-06）已解決

| 項目 | 解法 |
|---|---|
| UI 視覺與設計脫鉤；舊 slate 配色不適合 50+ 老闆 | 整套 design tokens（CSS 變數雙主題）+ Noto Sans TC + 字級放大 + 亮 / 暗切換 |
| 沒有 mobile 適配 | 桌面側欄 + 手機底部 tab bar（iOS safe-area inset） |
| 無法執行階段調主題 / 字級 | Tweaks 面板（light/dark + 6 brand 色 + 0.9–1.2× 字級，存 localStorage） |
| 高 RTT 環境僅 payables 有 skeleton | 統一 Skeleton primitive + 5 個 route loading.tsx |
| audit log 只覆蓋 payment / PO 修改與作廢 | 擴及 PO 建立 / supplier CRUD / 登入；新 5 個 enum 值 + Migration `20260506000000` |
| 收據還只能手動建單 | Google Drive 自動 OCR pipeline（拍照 → 5 min 內自動建 DRAFT），review queue 在 `/inbox/drafts` |
| 沒有操作紀錄頁 | `/logs` 頁面（近 7 日 + 4 KPI + 9 actions filter chips） |
| Postgres dev port 5444 在 Hyper-V 排除範圍 | 改 5544 + 更新文件 |

## ✅ v1（2026-05-05）已解決

| 項目 | 來源 | 解法 |
|---|---|---|
| 並發付款 race condition（兩視窗 over-pay） | A1 | Transaction 內 `SELECT ... FOR UPDATE` 鎖列 + re-validate |
| 初始付款 `parseFloat` 浮點誤差 | A2 | 抽出 `sumInitialPayments` 用 Decimal 累加 |
| `serverError` 洩漏 Prisma SQL 細節 | A3 | production 固定回「伺服器錯誤」，原始錯誤只進 server log |
| DELETE payment 內裸 prisma 跨租戶讀取 | A4 | `findFirst({ id, userId })` 取代 `findUniqueOrThrow` |
| PO 沒存付款條件快照 | B1-B4 | 加 `paymentTermType` / `paymentTermDays` nullable 欄位 + UI 覆寫流 |
| 付款方式 free text 無一致性 | B4 | input list datalist + 智慧推斷預設 |
| 表單斷網丟資料 | C1 | localStorage 暫存 24h + 400ms debounce |
| Tab 鍵流不連續 | C2 | 最後一列單價按 Tab 自動加新列 |
| 廠商 datalist iOS 失效 | C3 | 自製 SupplierCombobox + 最近使用排序 |
| 看板無排序 | C4 | 預設 dueDate asc + 多欄可切換 |
| PO 作廢時 Payment 留在 DB | D1 | 必須 `confirmDeletePayments=true`，同步刪除 + AuditLog |
| MinIO/OAuth env 缺失靜默用預設 | D2 | `lib/env.ts` 啟動時 Zod 驗證 12 個必填 |
| dashboard / payables 無查詢上限 | D3 | 加 `take: 2000` 上限 + Zod 驗證 traceItem 長度 |
| 送出無回饋 / 看板載入空白 | D4 | ToastProvider + payables/loading.tsx skeleton |
| 金額無千分位 / 品號 placeholder 誤導 | D5 | `formatTWD` 千分位 + placeholder 改成「品號（選填）」 |
| `paidAmount` 沒 DB 層 invariant | E1 | PostgreSQL CHECK constraint |
| middleware `/api/*` 全放行 | E2 | 由各路由的 `withAuth` 回 401 JSON（不 redirect 破壞 fetch）；守門測試 `api-auth-guard.test.ts` 逐支檢查 |
| PurchaseItem 手動帶 `purchaseOrder.userId` | E3 | scoped-prisma 加 `RELATION_SCOPED_MODELS` 自動注入 |
| scoped-prisma 注入邏輯無測試 | E4 | 12 個單元測試（含「攻擊者偽造 userId」） |

測試覆蓋率：3 個檔 / 24 個測試 → v1：4 / 46 → v1.1：24 / 252 → **v1.2：33 個檔 / 317 個測試**。

## 🟡 P1 — 上線後最好處理（v1.2 backlog）

| 項目 | 行動 |
|---|---|
| Caddy `/api/attachments/*` rate limit | 需要 caddy-rate-limit 第三方模組或改在應用層做 |
| MinIO Object Lock COMPLIANCE 模式 | bucket 建立時設定 `--with-lock`，對 isLocked attachment 套 retention |
| MinIO IAM 拆 `app-writer` / `admin-reader` | 目前 app 用 root credential（單 user 設計） |
| 附件上傳 API（POST /api/attachments）+ UI | 收據圖功能後端已備好，前端未接（v1 也未做） |
| 縮圖預生成（200px webp） | 上傳時 sharp 處理 |
| Sentry browser SDK 整合 | DSN 已留 env 槽 |
| Audit log CSV daily export | backup.sh 已含，但要確認跑得起來 |
| Cloudflare API token 自動化更新 DNS | 未來可寫 IaC 管理 DNS |
| Google OAuth redirect URI 自動化 | 目前手動加 |
| Drive sync 多 user 並行（目前序列跑） | 進入第二位老闆時改 promise pool |
| Drive sync 失敗重試沒有上限 | 每次重試會更新 `processedAt`，7 天期限永遠不到；加 `attempts` 欄位 |
| 作廢與刪除付款沒有畫面入口（只有 API），使用手冊卻寫了作廢流程 | 明細頁加按鈕 |
| 手動建單的發票號碼（`externalId`）與辨識的（`invoiceNumber`）是兩欄，同一張發票各建一次擋不住 | 合併成一欄並搬資料 |
| 折扣列（負單價）能辨識進草稿，但編輯頁存不了 | 決定折讓的表示方式後放寬 `decimalString` |
| AI 服務中斷期間的照片不會自動重新辨識 | 已存成金額 0 的待確認單據，要人工補填；可加「重新辨識」按鈕 |
| API 路由忘了包 `withAuth` 就等於公開 | middleware 對 `/api/*` 放行；可加測試掃描所有路由，確認有 `withAuth` 或在公開名單內 |
| 30 天後自動 hard delete discarded DRAFT + 清 MinIO | 排程 cron job（目前 soft delete 但沒 GC） |
| Drive sync 結果 webhook / 通知 | 目前需要 user 進 `/inbox/drafts` 才看得到，可加 LINE / email 提醒 |
| 字體本地化（Noto Sans TC self-host） | 目前載 Google Fonts CDN；自架可去除外部依賴 + 加密保護 |
| ESLint 9 + eslint-config-next 升版（消 `Unknown options: useEslintrc, extensions` 警告） | 目前 build phase 警告但不擋 |
| 升級至 Gemini 付費 Tier 取得 ZDR | Free Tier 可能用於模型訓練；敏感資料先擋掉 |

## 🔵 P2 — Phase 2 才需要

| 項目 | 觸發條件 |
|---|---|
| `userId` rename 為 `organizationId` | 多店面 / 多員工 |
| AI 辨識整合 V2（自有模型 / 對 Tesseract 比較） | 量大且成本敏感 |
| LINE 提醒 | Schema 已預留 `lineUserId` |
| `productId` 商品主檔 | 商品標準化需求出現 |
| Cloudflare R2 取代 MinIO | 跨地區性能需求 |
| `monthly` / aging 視圖 UI（柱狀圖） | API 已實作，UI 暫不畫 |
| `by-supplier` 視圖 UI | 同上 |
| 共用 Postgres instance | VPS RAM 連續 7 天 > 80% |

## ⚫ 已知不修

| 項目 | 為什麼不修 |
|---|---|
| Vite CJS deprecation 警告 | vitest 2.x 內建議題，3.x 會修 |
| eslint-visitor-keys EBADENGINE | 警告非錯誤；升 Node 20.19 即可 |
| favicon 404 | 已加 placeholder 但 build 後 standalone 沒帶；下次 rebuild 會修 |
| `next lint` deprecated 警告 | Next.js 16 才會強制；屆時遷移到 ESLint CLI |
| 某些 deprecated transitive deps | 等上游升 |
