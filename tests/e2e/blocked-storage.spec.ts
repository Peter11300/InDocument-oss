/** 瀏覽器封鎖站台資料時，讀 localStorage 會直接丟例外；整站不能因此當掉。 */
import { expect, test } from '@playwright/test';
import { openPoForm } from './open-po-form';

test('封鎖站台資料：頁面照常開、可以切換外觀與字級、表單可以填', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('The operation is insecure.', 'SecurityError'); },
    });
  });
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto('/payables', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: '應付帳款' })).toBeVisible();
  await page.getByRole('button', { name: '字級與外觀' }).click();
  await page.getByRole('button', { name: '大字', exact: true }).click();

  await openPoForm(page);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('第 1 列品名 / 規格').fill('高麗菜');
  await page.waitForTimeout(900); // 草稿暫存在 400 毫秒後寫入，也會碰到 localStorage
  await expect(page.getByLabel('第 1 列品名 / 規格')).toHaveValue('高麗菜');
  expect(crashes).toEqual([]);
});
