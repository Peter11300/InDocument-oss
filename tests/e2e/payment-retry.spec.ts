import { expect, test } from '@playwright/test';
import { IDLE_SAFE } from './idle-safe';
import { openPoForm } from './open-po-form';

test('新增進貨單：數量清空或打到一半的注音，畫面不會當掉', async ({ page }) => {
  await openPoForm(page);
  await page.getByPlaceholder('品名').first().fill('高麗菜');
  await page.getByLabel('第 1 列單價').fill('100');
  for (const half of ['', 'ㄅ', '1.']) {
    await page.getByLabel('第 1 列數量').fill(half);
    await expect(page.getByRole('heading', { name: '新增進貨單' })).toBeVisible();
  }
  await page.getByLabel('第 1 列數量').fill('3');
  await expect(page.getByText(/315/).first()).toBeVisible();
});

test('部分付款：伺服器已記帳但回應斷線，再按一次不會記兩筆', async ({ page }) => {
  const created = await page.request.post('/api/purchase-orders', {
    data: {
      supplierName: '斷線測試廠商',
      orderDate: '2026-12-01',
      taxRate: '0',
      items: [{ itemName: 'x', unit: '式', quantity: '1', unitPrice: '1000' }],
    },
  });
  const { id } = (await created.json()).data;

  await page.goto('/payables');
  const row = page.locator('tr').filter({ hasText: '斷線測試廠商' }).first();
  await row.getByRole('button', { name: '部分付款' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[inputmode="decimal"], input[type="number"]').first().fill('400');

  // 第一次：請求真的送到伺服器，但瀏覽器收不到回應
  await page.route('**/api/payments', async (route) => {
    await route.fetch(IDLE_SAFE);
    await route.abort('connectionreset');
  }, { times: 1 });
  const submit = dialog.locator('button[type="submit"]');
  await submit.click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(dialog).toHaveCount(0);

  const po = (await (await page.request.get(`/api/purchase-orders/${id}`)).json()).data;
  expect(po.payments).toHaveLength(1);
  expect(po.paidAmount).toBe('400.00');
});
