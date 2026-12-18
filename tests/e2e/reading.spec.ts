import { test, expect } from '@playwright/test';

test('大字模式會放大導覽和篩選文字，重新整理後保留', async ({ page }) => {
  await page.goto('/payables');
  const link = page.locator('aside').getByRole('link', { name: '應付帳款' });
  const filter = page.getByRole('button', { name: /^未付清/ }).last();
  const size = () => filter.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  await expect(link).toHaveAttribute('aria-current', 'page');
  const original = await size();
  expect(original).toBeGreaterThanOrEqual(15);
  await page.getByRole('button', { name: '字級與外觀' }).click();
  await page.getByRole('button', { name: '大字', exact: true }).click();
  await page.reload();
  await expect.poll(size).toBeGreaterThan(original);
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('手機可使用大字並看到所有帳款篩選', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/payables');
  await page.getByRole('button', { name: '更多功能' }).click();
  await page.getByRole('button', { name: '大字', exact: true }).click();
  await page.getByRole('button', { name: '關閉選單' }).click();
  const all = page.getByRole('button', { name: /^全部/ }).first();
  const rect = (await all.boundingBox())!;
  expect(rect.x + rect.width).toBeLessThanOrEqual(360);
  expect(rect.height).toBeGreaterThanOrEqual(44);
});
