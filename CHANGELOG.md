# Changelog

所有顯著變更均記錄於此檔。版本格式遵循 [Semantic Versioning](https://semver.org/)。

## [Unreleased]

### Changed — 變更
- **辨識模型改用 `gemini-3.5-flash-lite`**：Google 已於 2026-12-01 停用 `gemini-2.5-flash`。`.env` 還寫著 `gemini-2.5-flash`、`gemini-2.0-flash` 或 `gemini-1.5-flash` 的不用改，會自動換成新模型；`gemini-flash-latest` 照舊可用。
- 子套件 `tw-einvoice-vision` 的預設模型同步更換，並不再送 `thinkingConfig` 與 `temperature`，自訂模型時不會因參數不相容而失敗。

### Fixed — 修復
- 金鑰或帳號被 Google 擋下（402 預付餘額用完、403 金鑰或專案受限）時，視同額度用完、暫停後再試，不再把照片記成辨識失敗；Google 給的原因寫在伺服器紀錄。

## [v1.0.1] — 2026-12-20

主軸：**修正會記錯帳與漏單的問題**。已經自架的人建議更新，更新前請先看「升級注意」。

### Fixed — 修復
- **含稅收據確認後總額多 5%**；沒有明細的二聯式發票，草稿總額變成 0。
- **付款**：部分付款遇到斷線再按一次會記兩筆；同時刪除多筆付款時已付金額少扣；作廢與付款同時發生時，付款留在作廢單上。
- **到期日**：自動建立的待確認單據一律等於進貨日，月結供應商的單據確認後變成「今天到期」。現在建單與確認時都依付款條件計算，手動設過的到期日會保留。
- **Drive 同步漏單**：一次超過 10 張時其餘不會處理；額度用完當下那張停在「辨識中」；重複的發票反覆重試耗額度。
- 確認與捨棄同時發生時，單據可能「已確認又已捨棄」而從看板消失；同一張單同時確認兩次、編輯與確認同時發生時金額與品項不符。
- 0 元的單可以確認，之後從應付帳款消失 → 現在回 400 `ZERO_TOTAL`。
- 名稱相近但統編不同的供應商被當成同一家。
- 辨識金額對不上票面總額、或沒讀到日期的單據，不再標成「高信任」。
- 作廢或捨棄後，可以用同一個發票號碼重新建單、重傳同一個檔案。
- 台灣時間 00:00–07:59：逾期狀態、付款日與進貨日預設值、發票日期檢查不再用前一天（子套件 `tw-einvoice-vision` 一併修正）。
- 不存在的日期（例如 2026-02-30）會被擋下；辨識到民國年或不存在的日期不再讓建單失敗。
- 辨識結果的個資遮罩實際接上流程，並涵蓋括號區碼與 7 碼市話。
- 直接上傳收據遇到全站 AI 額度用完時，不再於 MinIO 留下沒有對應單據的圖檔。
- 辨識草稿沒有單位時編輯後存不了；新增進貨單清空數量時整頁當掉；超過 50 張時一鍵確認與批次過帳失敗；供應商欄位清空後存檔，舊值還在。
- `next build` 在記憶體較小的主機上型別檢查爆掉：改成只引用 `googleapis` 的 Drive 子模組，用量約 1.7GB → 0.55GB。

### Changed — 變更
- **稅額改成四捨五入到元**（原本算到分），與發票一致；依營業稅法第 14 條。用整張合計算，不逐項進位。已確認的單不變，草稿在確認時套用。
- 應付帳款、建單取號、進貨單清單的讀取量不再隨歷史單據增加；批次付款與批次確認改成整批處理。
- 登記付款只接受已確認的單（400 `PO_NOT_CONFIRMED`），金額必須大於 0；唯一值重複一律回 409（原本是 500）。
- 草稿確認的錯誤碼新增 409 `ALREADY_PROCESSED`，完整清單見 `docs/API.md`。

### Tests
- 新增屬性測試（fast-check）、付款狀態機的窮舉模型檢查、Z3 證明腳本（`scripts/proofs/`），以及真實 PostgreSQL 的並發與讀取量測試。

### 升級注意
- 有 5 個 migration，啟動時自動執行，**請先備份資料庫**。其中兩個會改既有資料，且只動待確認的單：
  - `20261219000001_backfill_due_date_manual`：手動改過到期日的草稿標成「手動」。
  - `20261220020000_backfill_ocr_draft_tax_included`：含稅的辨識草稿改成含稅計價，顯示金額不變。
- **已經確認的單不會自動更正。** 更新前確認過的含稅收據可能多記了 5%，請對照原始發票。可以用這段 SQL 找出可疑的單：
  ```sql
  SELECT po."orderNumber", po.total, a."ocrResult"->>'total' AS face_total
  FROM purchase_orders po JOIN attachments a ON a."purchaseOrderId" = po.id
  WHERE po.status = 'CONFIRMED' AND po."voidedAt" IS NULL AND po."taxIncluded" = false AND po."taxAmount" > 0
    AND jsonb_typeof(a."ocrResult"->'total') = 'number'
    AND abs(po.total - (a."ocrResult"->>'total')::numeric * 1.05) < 2;
  ```

## [v1.0.0] — 2026-12-18

**InDocument Open Source 首次正式釋出** — 可自架的進貨單據、應付帳款管理與台灣電子發票 OCR 辨識平台。

### Highlights
- **企業級後台介面與閱讀體驗**：清爽專業的後台視覺架構、亮暗主題切換、大字閱讀比例設定、桌機 `⌘K` 快捷搜尋與行動端底部導覽列。
- **應付帳款與進貨管理**：
  - 儀表板（SQL 聚合月趨勢、供應商佔比、品項單價走勢、即將到期清單）。
  - 應付帳款看板（未付優先查詢、逾期／7 天內到期統計、單筆與批次過帳、DB `CHECK` 防超付約束）。
  - 進貨單據與供應商主檔（`decimal.js` 精準稅額運算、`pg_advisory_xact_lock` 防撞單號、台灣 8 碼統編自動查詢經濟部商工資料）。
  - 不可篡改稽核紀錄（PostgreSQL trigger 保護 `audit_logs`）。
- **電子發票 OCR 與 7 層免費額度熔斷保護**：
  - 支援免 Drive OAuth 直傳收據辨識與選配 Google Drive 自動同步。
  - 內建 7 層 Gemini 預算守門（緊急總開關、上游 429 立即冷卻不重試、全站 RPM 節流、PostgreSQL 原子預扣全站日／月與單戶日上限、Fail-Closed 保護與 token 用量統計），預設全面壓在 Google AI Studio Free Tier 內。
- **零門檻自架體驗**：
  - 提供 `docker-compose.quickstart.yml`（2 分鐘免 OAuth、免 MinIO 本機體驗，自動載入示範資料）。
  - 提供完整正式自架 `docker-compose.yml`（Caddy 自動 HTTPS + Next.js + PostgreSQL 16 + MinIO + Cron + 容器記憶體上限）。
  - 附帶 MIT 授權獨立子套件 `packages/tw-einvoice-vision`。
