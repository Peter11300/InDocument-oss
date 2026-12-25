import { expect, test } from '@playwright/test';
import { openPoForm } from './open-po-form';

/** iOS 15.0～15.3 沒有 crypto.randomUUID（src/instrumentation-client.ts 補上）。電腦版 Chromium 拿掉它來模擬 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (Crypto.prototype as { randomUUID?: unknown }).randomUUID;
  });
});

test('舊 iPhone 建單：建好就離開表單，不會顯示失敗讓人再按一次', async ({ page }) => {
  let created = 0;
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.url().endsWith('/api/purchase-orders') && r.ok()) created += 1;
  });
  await openPoForm(page);
  await page.getByLabel('供應商', { exact: true }).filter({ visible: true }).fill('舊手機建單');
  await page.keyboard.press('Escape');
  await page.getByLabel('第 1 列品名 / 規格').fill('高麗菜');
  await page.getByLabel('第 1 列數量').fill('1');
  await page.getByLabel('第 1 列單價').fill('100');
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).not.toHaveURL(/\/new$/);
  await expect(page.getByText('網路連線失敗')).toHaveCount(0);
  expect(created).toBe(1);
});

test('舊 iPhone 登記付款：按一次就記好，視窗關掉並顯示完成', async ({ page }) => {
  const res = await page.request.post('/api/purchase-orders', {
    data: {
      supplierName: '舊手機付款',
      orderDate: '2026-12-01',
      taxRate: '0',
      items: [{ itemName: '高麗菜', unit: '式', quantity: '1', unitPrice: '1000' }],
    },
  });
  const { id } = (await res.json()).data;
  await page.goto('/payables');
  await page.locator('tr').filter({ hasText: '舊手機付款' }).first().getByRole('button', { name: '部分付款' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[inputmode="decimal"]').first().fill('100');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('已登記 舊手機付款 付款')).toBeVisible();
  const po = (await (await page.request.get(`/api/purchase-orders/${id}`)).json()).data;
  expect(po.payments).toHaveLength(1);
});
