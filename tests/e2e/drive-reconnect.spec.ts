import { test, expect } from '@playwright/test';

test.use({ storageState: 'tests/e2e/.auth/drive-paused.json' });

test('Drive 授權失效：其他頁面也有提示，重新連結會走 Google 登入並預選同一個帳號', async ({ page }) => {
  // 以前是用網址直接導過去（GET），Auth.js 會回 Configuration 錯誤頁
  const calls: { method: string; loginHint: string | null }[] = [];
  await page.route((url) => url.pathname === '/api/auth/signin/google', async (route) => {
    calls.push({ method: route.request().method(), loginHint: new URL(route.request().url()).searchParams.get('login_hint') });
    await route.fulfill({ json: { url: new URL('/settings/drive?returned=1', page.url()).href } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/payables');
  const notice = page.getByRole('link', { name: /Google Drive 授權已失效.*重新連結/ });
  await expect(notice).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await notice.click();
  await expect(page).toHaveURL(/\/settings\/drive$/);
  await expect(page.getByText('Google Drive 已連結')).toHaveCount(0);
  await page.getByRole('button', { name: '重新連結 Google Drive' }).click();
  await expect(page).toHaveURL(/returned=1$/);
  expect(calls).toEqual([{ method: 'POST', loginHint: 'drive-paused@test.local' }]);
});
