# InDocument 隱私說明

> 本文依台灣《個人資料保護法》§8 之告知義務撰寫，提供使用者在啟用各項功能前充分了解資料處理範圍。
>
> **給自架者**：這是範本。正式對外提供服務前，請依你的實際部署（主機地區、聯絡窗口、保留政策）修改本文，並視需要諮詢法律專業意見。

## 一、基本資料處理

### 蒐集範圍
- Google 帳號基本資訊：email、name、image（用於登入識別）
- 業務資料：自填的供應商、進貨單、付款紀錄
- 操作紀錄（AuditLog）：登入、付款、進貨單變更等敏感操作的時間與來源 IP

### 利用方式
- 僅用於本系統之進貨付款管理
- 不外傳第三方（除下述「Drive 自動 OCR」功能特別說明外）

### 保留期限
- 自註冊起至使用者要求刪除為止

## 二、Google Drive 自動 OCR 功能（v4 plan）

> 此功能為**選用**，需使用者主動於 `/settings/drive` 連結後才會啟用。

### 1. 蒐集目的
自動辨識使用者上傳到指定 Drive 資料夾內的進貨單照片，並產生草稿進貨單以加快建單作業。

### 2. 個人資料類別
進貨單影像（含廠商名稱、品項、金額；可能含聯絡人姓名 / 手機 / 地址等）。

### 3. 利用之期間、地區、對象
- **OCR 階段**：影像於 Google Drive (美國) 進行**內建 OCR**（透過 `files.copy` 為 Google Doc 自動觸發）；
  暫時 Doc 處理完即被本系統 `files.delete` 清除（不留於使用者 Drive）。
- **結構化階段**：OCR 產出之**純文字**（不含原圖）傳送至 Google Gemini API (美國) 結構化分析。
- **本系統儲存**：圖片副本另存於本系統部署主機上的 MinIO 物件儲存（實際所在地區依部署者選擇的主機而定）。
- **保留期限**：至使用者於 `/settings/drive` 解除連結，或要求刪除特定進貨單為止。
- **跨境傳輸**：影像 + 文字在使用者授權下，傳輸至美國境內 Google 伺服器處理。

### ⚠️ Gemini Free Tier 政策提醒（重要）
依 Google 官方公告，**Gemini API Free Tier 之請求可能用於改善服務**（即可能用於模型訓練或品質提升），
**並非 Zero Data Retention（ZDR）**。

- 使用者敏感資料（含人名、聯絡資訊、特定商業機密）**不建議放入** Drive 同步資料夾
- 系統已在 prompt 層級指示 Gemini 不要回傳人名 / 手機 / 地址，並在伺服器端用 regex 兜底遮罩，
  但無法保證 Google 端的內部處理不留資料
- 後續 InDocument 可能視需要升級至 Gemini 付費 Tier 取得 ZDR；屆時將更新本告知

### 4. 蒐集當事人之權利
1. **拒絕**：不啟用此功能不影響其他系統使用
2. **隨時撤回**：於 `/settings/drive` 點擊「解除連結」即停止同步；不刪除既有資料
3. **要求刪除**：對個別 待確認單據可「捨棄」（30 天後 hard delete + 清 MinIO）；
   要全面刪除 OCR 產生之歷史資料請聯絡系統管理員
4. **查閱與複製**：可於 InDocument 介面隨時查看自己的所有資料

### 5. 不提供之影響
- 無法使用 Drive 自動建單功能
- 仍可正常使用 InDocument 之手動建單、付款記錄、應付帳款看板等所有其他功能

### 6. 安全防護
- OAuth scope 採 `drive.file` + `drive.readonly`：前者讓 app 建/刪暫時 Doc 跑 OCR；後者讓系統能列/讀你上傳到「InDocument 收據」資料夾的檔案（沒有它，OAuth 規則會讓 app 看不到 user 自己上傳的檔案）。系統不會主動讀取該資料夾以外的內容；`drive.readonly` 為 Restricted scope，公開上線需 Google CASA Tier 2 審查
- Server-side 重算所有金額（不信任 OCR 結果），防止 prompt injection 篡改帳目
- PII 三層遮罩：prompt 指示 + 伺服器端 regex 兜底 + 入庫前再驗
- 圖片暫時 Google Doc 處理完立即刪除
- Cron 同步僅以 `X-Cron-Secret` header 認證，無外部觸發風險

## 三、聯絡管道

如需要查詢、修改、刪除個人資料，請洽：
- Email：（系統管理員 email）
- 系統內建議：使用 `/settings/drive` 解除連結 + 個別捨棄 DRAFT
