import { test, expect } from '@playwright/test';
import { IDLE_SAFE } from './idle-safe';

test('已登入從登入書籤返回帳款，登出後可回到登入畫面', async ({ page }) => {
  await page.goto('/login?callbackUrl=https%3A%2F%2Fexample.org');
  await expect(page).toHaveURL(/\/payables$/);
  await page.locator('aside').getByRole('button', { name: '登出' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.reload();
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible();
});

// Auth.js 每個請求都會順手更新登入 cookie；登出當下還在路上的請求，晚到的回應會把 cookie 寫回來
test('登出時有請求晚到、把登入 cookie 寫回來 → 仍然要登出', async ({ page, context }) => {
  await page.goto('/payables');
  let signouts = 0;
  await page.route('**/api/auth/signout', async (route) => {
    const before = await context.cookies();
    const response = await route.fetch(IDLE_SAFE);
    if (++signouts > 1) return route.fulfill({ response });
    await context.addCookies(before);
    const { 'set-cookie': _cleared, ...headers } = response.headers();
    await route.fulfill({ response, headers });
  });
  await page.locator('aside').getByRole('button', { name: '登出' }).click();
  await expect.poll(() => signouts, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /Google/ })).toBeVisible();
  await page.goto('/payables');
  await expect(page).toHaveURL(/\/login/);
});

test.describe('未登入', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('連按兩次只啟動一次 Google 登入', async ({ page }) => {
    let attempts = 0;
    await page.route(url => url.pathname === '/api/auth/signin/google', async route => {
      attempts++;
      await new Promise(resolve => setTimeout(resolve, 450));
      await route.fulfill({ json: { url: new URL('/login?returned=1', page.url()).href } });
    });
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Google/ }).dblclick();
    await expect(page).toHaveURL(/returned=1$/, { timeout: 15000 });
    expect(attempts).toBe(1);
    await expect(page.getByRole('button', { name: /Google/ })).toBeEnabled();
  });
});
