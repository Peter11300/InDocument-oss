/** 新增進貨單的供應商下拉選單：結構合法（讀屏軟體才唸得對），鍵盤與滑鼠都選得到。 */
import { expect, test } from '@playwright/test';
import { openPoForm } from './open-po-form';

test.use({ storageState: 'tests/e2e/.auth/inbox.json' });

test('選單底下只有選項與分組標題，鍵盤與滑鼠都選得到', async ({ page }) => {
  for (const name of ['下拉甲', '下拉乙']) {
    expect((await page.request.post('/api/suppliers', { data: { name } })).ok()).toBe(true);
  }
  await page.request.post('/api/purchase-orders', {
    data: { supplierName: '下拉甲', orderDate: '2026-12-01', taxRate: '0', items: [{ itemName: 'x', unit: '式', quantity: '1', unitPrice: '1' }] },
  });
  await openPoForm(page);
  const input = page.getByLabel('供應商', { exact: true });
  await input.click();
  const list = page.getByRole('listbox');
  await expect(list.getByText('最近使用')).toBeVisible();
  await expect(list.getByText('全部')).toBeVisible();
  // listbox 底下只准 li，而且每個都要標明是選項或純顯示的標題
  const roles = await list.evaluate((ul) =>
    [...new Set([...ul.children].map((c) => `${c.tagName} ${c.getAttribute('role')}`))].sort());
  expect(roles).toEqual(['LI option', 'LI presentation']);

  await input.fill('下拉');
  await expect(list.getByRole('option')).toHaveCount(2);
  const names = (await list.getByRole('option').allInnerTexts()).map((s) => s.slice(0, 3));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue(names[1]);
  await input.fill('下拉');
  await list.getByRole('option').first().click();
  await expect(input).toHaveValue(names[0]);
});
