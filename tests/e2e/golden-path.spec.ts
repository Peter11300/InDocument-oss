/**
 * 黃金路徑 E2E：登入 → 建進貨單（自動建廠商）→ 看板顯示 → 付款 → 看板更新
 *
 * 測這條 = 測整套核心價值（應付帳款看板）。
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('golden path：建單 → 看板 → 過帳 → 看板清除', async ({ page }) => {
  // === Step 1：訪問 /payables 不被踢到 /login ===
  await page.goto('/payables');
  await expect(page).toHaveURL(/\/payables/);
  await expect(page.getByRole('heading', { name: '應付帳款' })).toBeVisible();
  // 初始：看板沒資料
  await expect(page.getByText('目前沒有應付項目')).toBeVisible();

  // === Step 2：建進貨單（用 supplierName 自動建廠商）===
  await page.goto('/purchase-orders/new');
  await expect(page.getByRole('heading', { name: '新增進貨單' })).toBeVisible();

  // 填廠商
  const supplierInput = page.getByPlaceholder(/輸入供應商名稱/);
  // 剛載入的 0.4 秒內，串流送來、還沒換上去的隱藏副本也會被找到
  await expect(supplierInput).toHaveCount(1);
  await supplierInput.fill('測試廠商 E2E');
  // combobox 沒有候選（因為廠商不存在），按 Esc 關閉下拉
  await page.keyboard.press('Escape');

  // 填第一列品項
  await page.getByPlaceholder('品名').first().fill('PE 塑膠粒');

  // 數量、單價（用 input[inputmode="decimal"]）
  const decimalInputs = page.locator('input[inputmode="decimal"]');
  await decimalInputs.nth(0).fill('10'); // quantity
  await decimalInputs.nth(1).fill('100'); // unitPrice

  // 含稅總計：10*100 = 1000 + 5% = 1050（Intl 在 Node 20 輸出 $1,050）
  await expect(page.getByText(/1,050/).first()).toBeVisible({ timeout: 5000 });

  // 點「確認建立」
  await page.getByRole('button', { name: '確認建立' }).click();

  // === Step 3：跳到 /payables 看板顯示這筆 ===
  await page.waitForURL(/\/payables/, { timeout: 15000 });
  await expect(page.getByRole('cell', { name: '測試廠商 E2E' })).toBeVisible({
    timeout: 10000,
  });
  // 確認金額（cell 中含 1,050）
  await expect(page.locator('tr').filter({ hasText: '測試廠商 E2E' }).first()).toContainText(
    '1,050',
  );

  // === Step 4：點「過帳」一鍵全付 ===
  await page
    .locator('tr')
    .filter({ hasText: '測試廠商 E2E' })
    .first()
    .getByRole('button', { name: '過帳', exact: true })
    .click();

  // 過帳 modal 顯示（標題：「一鍵過帳」 / 批次時為「批次過帳 (N 筆)」）
  await expect(page.getByRole('heading', { name: /過帳/ })).toBeVisible();
  // 確認過帳
  await page.getByRole('button', { name: /確認過帳/ }).click();

  // === Step 5：看板更新，這筆消失 ===
  await expect(page.getByRole('cell', { name: '測試廠商 E2E' })).toHaveCount(0, {
    timeout: 10000,
  });
  await expect(page.getByText('目前沒有應付項目')).toBeVisible();
});
