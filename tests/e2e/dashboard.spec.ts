/**
 * 儀表板基本顯示。
 */
import { test, expect } from '@playwright/test';

test('Dashboard 載入：標題 + KPI + 圖表', async ({ page }) => {
  await page.goto('/dashboard');
  // 等資料載入完（有 useQuery，剛開始顯示「載入中...」）
  // TopBar 將標題改成精簡的「儀表板」
  await expect(
    page.getByRole('heading', { name: '儀表板' }),
  ).toBeVisible({ timeout: 15_000 });

  // 4 個 KPI 卡
  await expect(page.getByText('本月進貨', { exact: true })).toBeVisible();
  await expect(page.getByText('本月單數', { exact: true })).toBeVisible();

  // 圖表區塊（標題）
  await expect(page.getByText('近 6 個月進貨趨勢')).toBeVisible();
  await expect(page.getByText('即將到期應付帳款')).toBeVisible();
});

test('Nav 導航能用', async ({ page }) => {
  await page.goto('/dashboard');
  // 限定在側邊 nav，避免主內容區同名連結（如「+ 新增進貨單」）造成 strict mode violation
  const nav = page.locator('aside');

  await nav.getByRole('link', { name: /應付帳款/ }).click();
  await expect(page).toHaveURL(/\/payables/);

  await nav.getByRole('link', { name: /進貨單/ }).click();
  await expect(page).toHaveURL(/\/purchase-orders/);

  await nav.getByRole('link', { name: /供應商/ }).click();
  await expect(page).toHaveURL(/\/suppliers/);

  await nav.getByRole('link', { name: /儀表板/ }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});
