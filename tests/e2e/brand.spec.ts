import { test, expect } from '@playwright/test';

test('側欄使用品牌原色', async ({ page }) => {
  await page.goto('/payables');
  await expect(page.locator('aside img:visible')).toHaveAttribute('src', /\/logo-mark\.svg(\?|$)/);
});

test.describe('登入頁', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('桌機及手機的亮暗主題皆保留藍底標誌', async ({ page }) => {
    await page.goto('/login');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(mode => document.documentElement.dataset.theme = mode, theme);
        const logo = page.locator('main img:visible');
        await expect(logo).toHaveAttribute('src', /\/logo-mark\.svg(\?|$)/);
        await expect(logo).toHaveJSProperty('naturalWidth', 64);
      }
    }
  });
});
