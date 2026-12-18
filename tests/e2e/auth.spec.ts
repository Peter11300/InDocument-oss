/**
 * 登入相關行為。
 */
import { test, expect } from '@playwright/test';

test('已登入訪問 /payables 直接進得去', async ({ page }) => {
  await page.goto('/payables');
  await expect(page).toHaveURL(/\/payables/);
  await expect(page.getByRole('heading', { name: '應付帳款' })).toBeVisible();
});

test('已登入訪問 / 會被導去（不停留在 /）', async ({ page }) => {
  await page.goto('/');
  // / 會 redirect 到 /payables 或 /dashboard（任一個都算對）
  await expect(page).not.toHaveURL(/\/$/);
});

test('未登入訪問 /payables → /login', async ({ browser }) => {
  // 用空 storageState 模擬未登入
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto('/payables');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('button', { name: /Google/i })).toBeVisible();
  await ctx.close();
});

test('未登入訪問 /api/payables → 401 JSON', async ({ playwright, baseURL }) => {
  const ctx = await playwright.request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  const r = await ctx.get('/api/payables');
  expect(r.status()).toBe(401);
  const body = await r.json();
  expect(body.error.code).toBe('UNAUTHORIZED');
  await ctx.dispose();
});
