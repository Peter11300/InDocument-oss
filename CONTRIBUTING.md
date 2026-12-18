# 參與貢獻（Contributing to InDocument）

感謝你對 InDocument 的興趣！無論是回報 bug、改進台灣發票辨識規則、優化行動端 UX 或補齊文件，都非常歡迎。

## 開發環境設定

1. 安裝 Node.js 20+ 與 Docker Desktop。
2. Fork 並 clone 本專案：
   ```bash
   git clone <your-fork-url>
   cd indocument
   npm install
   ```
3. 啟動本機 PostgreSQL 與 MinIO：
   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```
4. 建立 `.env`（可開啟 `DEMO_AUTH_ENABLED=true` 跳過 Google OAuth 設定）：
   ```bash
   cp .env.example .env
   ```
   至少填入 `AUTH_SECRET`（任意 16 字元以上字串）並設定 `DEMO_AUTH_ENABLED="true"`。
5. 套用資料庫 migration 並啟動開發伺服器：
   ```bash
   npx prisma migrate dev
   npx prisma db seed
   npm run dev
   ```

## 提交 PR 前檢查

請確保以下指令皆通過：

```bash
npm run typecheck
npm run lint
npm test
```

如果修改涉及資料庫 schema、API route 或權限隔離（`scoped-prisma`），請一併執行整合測試（需啟動 Docker）：

```bash
npm run test:integration
```

## 開發原則

- **金額運算**：一律使用 `decimal.js`，避免 JavaScript 浮點誤差。
- **多租戶安全**：所有使用者業務查詢皆須透過 `scoped-prisma`，禁止在 route handler 裸查未帶 `userId` 的資料。
- **測試資料去識別化**：提交發票或收據測試樣本時，**嚴禁包含真實店家發票號碼、真實聯絡人個資或真實統編收據照片**，請使用合成樣本。
- **Commit 訊息**：建議採用 Conventional Commits（`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`）。

## 授權同意

提交 Pull Request 即表示你同意將貢獻內容以本專案所採用的授權條款釋出（主專案為 AGPL-3.0；`packages/tw-einvoice-vision` 為 MIT）。
