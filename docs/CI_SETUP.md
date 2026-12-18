# CI / CD 設定指南

GitHub Actions 兩個 workflow：
- **`.github/workflows/ci.yml`**：每次 push / PR 跑 typecheck + 317 unit / integration（vitest 全部）+ 8 E2E（Playwright + testcontainer）+ production build
- **`.github/workflows/deploy.yml`**：**手動觸發**（`workflow_dispatch`）— 跑完 CI 後 rsync 程式碼到你的 VPS 並跑 `deploy.sh`。
  預設不會自動部署，fork 下來不設定也不會失敗。

## 啟用自動部署（自架者，一次性）

### 1. Fork / clone 後 push 到你自己的 repo

### 2. 設 GitHub variables 與 secrets

到 repo → **Settings → Secrets and variables → Actions → Variables**：

| Name | 範例 | 說明 |
|---|---|---|
| `PUBLIC_URL` | `https://your-domain.example` | 部署後外部 smoke test 打的網址 |
| `DEPLOY_PATH` | `/opt/indocument` | VPS 上的部署目錄（預設 `/opt/indocument`） |

接著切到 **Secrets** 分頁：

到 repo → **Settings → Secrets and variables → Actions → New repository secret**：

| Name | Value | 說明 |
|---|---|---|
| `VPS_HOST` | `<VPS_IP>` | VPS IP |
| `VPS_USER` | `deploy` | SSH 用戶（`bootstrap-vps.sh` 會建立 `deploy`） |
| `SSH_PRIVATE_KEY` | 部署專用私鑰整檔內容 | 含 `-----BEGIN OPENSSH PRIVATE KEY-----` 與 `END...` 行 |

建議為 CI 另外產一把部署專用金鑰，不要用你個人的私鑰：
```bash
ssh-keygen -t ed25519 -f ~/.ssh/indocument_deploy -C "github-actions-deploy"
# 公鑰貼進 VPS 的 /home/deploy/.ssh/authorized_keys；私鑰整檔貼到 GitHub secret
```

### 3. （建議）設 production environment 保護

到 repo → **Settings → Environments → New environment** → 名稱 `production`：
- 勾 **Required reviewers**（至少 1 個 reviewer）→ 部署需手動 approve
- 勾 **Wait timer**（如 5 分鐘）→ 緊急時可取消
- 限制 deployment branch 為 `main`

## CI 跑什麼

每次 push / PR 觸發以下序列（單個 ubuntu-latest runner）：

1. **`npm install`**（~60 秒，cached）
2. **`prisma generate`**（~5 秒）
3. **`npm run typecheck`** — TS 0 錯誤 gate
4. **`npm run test:coverage`** — 198 unit tests + **80% 覆蓋率 gate**（不到會 fail）
5. **`npm run test:integration`** — 58 integration tests via testcontainer Postgres
6. **`npx playwright install chromium --with-deps`** — Chromium + 系統相依
7. **`npm run test:e2e`** — 8 E2E tests via Playwright + testcontainer
8. **金額計算 cross-check 對拍**

第二個 job 並行：production build 驗證。

預估總時間：**4-6 分鐘**。

### 失敗時上傳的 artifacts

- `coverage-report/` — 永遠上傳（`coverage/` 目錄含 HTML 報告）
- `playwright-report/` — 失敗時上傳（含截圖、影片、trace）

PR 上看 Actions tab → 失敗 job → Artifacts 下載查看。

## Deploy 跑什麼

只在 Actions 頁面手動按 **Run workflow** 觸發（PR 永遠不會跑，避免 secrets 外洩）：

1. **等 CI workflow 完成**（`needs: test` + `uses: ./.github/workflows/ci.yml`）
2. （若有設）等 production environment reviewer approve
3. **rsync 程式碼到 `/opt/indocument/`**（不含 node_modules / data / .env.local）
4. **SSH 到 VPS 跑 `deploy.sh`** — 自動：
   - env 檢查
   - 資料完整性 pre-flight
   - DB 備份
   - `docker compose up -d --build app`
   - 等 `Ready in ...`
   - 內部 smoke test
5. **外部 HTTPS smoke test**（`vars.PUBLIC_URL`）

任一步失敗：rollback 步驟見 `docs/RUNBOOK.md` 「緊急回滾」段。

## 本地跑同樣的測試

```bash
# 確認 Docker Desktop 啟動
npm test                  # unit only（最快）
npm run test:coverage     # unit + 覆蓋率 gate
npm run test:integration  # integration（需 Docker）
npm run test:e2e          # E2E（需 Docker + 會自動啟 dev server）
npm run test:all          # unit + integration（不含 E2E，留給 CI）
```

## 常見問題

### Q: CI 在 npm install 步驟超時
**A**: lockfile 與 package.json 不同步。本地 `rm -rf node_modules package-lock.json && npm install` 重新產出 lockfile，commit 推上去。

### Q: testcontainer 在 GitHub Actions 跑不起來
**A**: ubuntu-latest 內建 Docker，原則上可跑。若仍失敗：
- 查 testcontainers logs（artifacts）
- 確認 image `postgres:16-alpine` 可被 pull（無 rate limit）
- 改用 `services:` block 提供 Postgres，set `INTEGRATION_DB_URL` env 跳過 testcontainer

### Q: Playwright E2E 在 CI 飄移
**A**: 看 `playwright-report/` 截圖。常見：
- chromium 沒 `--with-deps` → 缺系統字型；現在已加
- next dev 啟動超過 180s → CI runner 慢；已預留 timeout
- 元素 selector 不穩 → 用 `getByRole`，避免 CSS class

### Q: deploy 失敗 / VPS 沒同步
**A**: 確認 GitHub secrets 都設好；查 deploy job log 第一步「設置 SSH key」是否成功。`ssh-keyscan` 失敗時改用 known_hosts secret。

### Q: 我想跳過 CI 直接合併
**A**: PR 可加 `[skip ci]` 在 commit message。但 deploy 不會跑（main push 才會），所以更直接的方式是 push to main 後手動 approve production env。
