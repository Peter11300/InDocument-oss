/**
 * 供應商 CRUD（透過 /suppliers 頁面）
 *
 * v1.4 更新：表單分成 4 個 section（基本資訊 / 聯絡方式 / 付款條件 / 銀行 / 其他），
 * 第一個 select 變成「商品類別」（SupplierCategory enum），付款條件 select 變成第二個。
 * Submit 按鈕從「儲存」改為 mode-aware「新增供應商」/「儲存變更」（在 sticky footer）。
 */
import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('換了匯款帳號：操作紀錄頁一眼看得到，只露末 4 碼', async ({ page }) => {
  const created = await page.request.post('/api/suppliers', { data: { name: '換帳號廠商', bankAccountNumber: '80812345678901' } });
  const { id } = (await created.json()).data;
  const res = await page.request.patch(`/api/suppliers/${id}`, {
    data: {
      name: '換帳號廠商（新）', phone: '061234567', email: 'a@example.com', notes: '同時改很多欄', taxId: '12345678',
      bankAccountNumber: '70099998882223',
    },
  });
  expect(res.ok()).toBe(true);
  await page.goto('/logs');
  const row = page.locator('tr').filter({ hasText: id }).filter({ hasText: '修改供應商' });
  await expect(row).toContainText('匯款帳號：從 「…8901」 改為 「…2223」');
  await page.request.delete(`/api/suppliers/${id}`);
});

test('新增 + 編輯 + 刪除供應商', async ({ page }) => {
  await page.goto('/suppliers');
  await expect(page.getByRole('heading', { name: '供應商管理' })).toBeVisible();

  // === 新增 ===
  // 點搜尋列右側的「+ 新增供應商」按鈕（手機版只有 + icon、用 plus icon button）
  await page
    .locator('button')
    .filter({ hasText: '新增供應商' })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: '新增供應商' });

  // 名稱：基本資訊 section 第一個 input
  await dialog.locator('input').first().fill('E2E 供應商 A');
  // 付款條件 select：v1.4 後第一個 select 是「商品類別」，付款條件變成第二個
  await dialog.locator('select').nth(1).selectOption('NET_DAYS');
  await dialog.locator('input[type="number"]').fill('30');
  // Submit 按鈕：mode='create' 時名為「新增供應商」（在 sticky footer 內）
  await dialog
    .getByRole('button', { name: '新增供應商', exact: true })
    .click();

  await expect(page.getByRole('cell', { name: 'E2E 供應商 A' })).toBeVisible({
    timeout: 15_000,
  });

  // === 編輯：改成 EOM 60 天 ===
  await page
    .locator('tr')
    .filter({ hasText: 'E2E 供應商 A' })
    .getByRole('button', { name: '編輯' })
    .click();
  const editDialog = page.getByRole('dialog', { name: '編輯供應商' });
  // 同上：付款條件是第二個 select
  await editDialog.locator('select').nth(1).selectOption('EOM_NET_DAYS');
  await editDialog.locator('input[type="number"]').fill('60');
  // edit 模式 submit 按鈕名為「儲存變更」
  await editDialog
    .getByRole('button', { name: '儲存變更', exact: true })
    .click();

  // 等 modal 關 + router.refresh() 完
  await expect(editDialog).toBeHidden({ timeout: 10_000 });
  await page.waitForLoadState('networkidle');

  await expect(
    page.locator('tr').filter({ hasText: 'E2E 供應商 A' }).getByText(/月結.*60/),
  ).toBeVisible({ timeout: 15_000 });

  // === 刪除（先按「刪除」叫出確認，再按「確認」）===
  await page
    .locator('tr')
    .filter({ hasText: 'E2E 供應商 A' })
    .getByRole('button', { name: '編輯' })
    .click();
  const delDialog = page.getByRole('dialog', { name: '編輯供應商' });
  await delDialog.getByRole('button', { name: /刪除/ }).click();
  await delDialog.getByRole('button', { name: '確認', exact: true }).click();

  await expect(page.getByRole('cell', { name: 'E2E 供應商 A' })).toHaveCount(0, {
    timeout: 15_000,
  });
});
