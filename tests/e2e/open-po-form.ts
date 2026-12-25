import { expect, type Page } from '@playwright/test';

/**
 * 打開新增／編輯進貨單，等到畫面上只剩一份表單才回來。
 * 剛載入時畫面外會短暫多一份還沒換上來的表單，同一個欄位會找到兩個，Playwright 不重試、直接判失敗。
 * 先等看得到的那份出現，再等另一份消失；只等「剩一份」的話，可能等到的是還沒換上來的那份。
 */
export async function openPoForm(page: Page, path = '/purchase-orders/new') {
  await page.goto(path);
  const supplier = page.getByLabel('供應商', { exact: true });
  await expect(supplier.filter({ visible: true })).toHaveCount(1);
  await expect(supplier).toHaveCount(1);
}
