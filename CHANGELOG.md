# Changelog

所有顯著變更均記錄於此檔。版本格式遵循 [Semantic Versioning](https://semver.org/)。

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
