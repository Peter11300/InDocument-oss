/** 待確認收件匣與 Drive 設定頁的按鈕：斷網或伺服器出錯要有提示、送出中不能再按。 */
import { expect, test, type Page } from '@playwright/test';
import { IDLE_SAFE } from './idle-safe';

test.use({ storageState: 'tests/e2e/.auth/inbox.json' });

const NETWORK = '網路連線失敗，請稍後再試';

/** 一張草稿的卡片 */
const card = (page: Page, n: number) =>
  page.locator('div.rounded-lg').filter({ has: page.getByText(`草稿品項 ${n}`, { exact: true }) });

test('確認：斷網有提示、不會整頁換掉；網路恢復後再按就成功', async ({ page, context }) => {
  await page.goto('/inbox/drafts');
  const target = card(page, 0);
  const confirm = target.getByRole('button', { name: '確認' });
  await context.setOffline(true);
  await confirm.click();
  await expect(target.getByRole('alert')).toHaveText(NETWORK);
  await expect(confirm).toBeEnabled();
  await context.setOffline(false);
  await confirm.click();
  await expect(target).toHaveCount(0);
});

test('確認：伺服器只回錯誤網頁（502）也有提示', async ({ page }) => {
  await page.goto('/inbox/drafts');
  await page.route('**/api/drafts/*/confirm', (route) =>
    route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }));
  await card(page, 1).getByRole('button', { name: '確認' }).click();
  await expect(card(page, 1).getByRole('alert')).toContainText('502');
});

test('確認：連按兩次只送一次，送出中捨棄也按不下去', async ({ page }) => {
  await page.goto('/inbox/drafts');
  const target = card(page, 1);
  let sent = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/drafts/*/confirm', async (route) => {
    sent += 1;
    await hold;
    await route.continue();
  });
  await target.getByRole('button', { name: '確認' }).dblclick();
  await expect(target.getByRole('button', { name: '捨棄' })).toBeDisabled();
  release();
  await expect(target).toHaveCount(0);
  expect(sent).toBe(1);
});

test('捨棄：斷網有提示，再按就成功', async ({ page, context }) => {
  await page.goto('/inbox/drafts');
  page.on('dialog', (d) => d.accept());
  const target = card(page, 2);
  const discard = target.getByRole('button', { name: '捨棄' });
  await context.setOffline(true);
  await discard.click();
  await expect(target.getByRole('alert')).toHaveText(NETWORK);
  await context.setOffline(false);
  await discard.click();
  await expect(target).toHaveCount(0);
});

test('確認：伺服器已確認但回應斷線 → 清單自己更新，不會對著已確認的單一直按', async ({ page }) => {
  await page.goto('/inbox/drafts');
  await page.route('**/api/drafts/*/confirm', async (route) => {
    await route.fetch(IDLE_SAFE);
    await route.abort('connectionreset');
  });
  await card(page, 3).getByRole('button', { name: '確認' }).click();
  await expect(card(page, 3)).toHaveCount(0);
});

test('批次確認：第一批成功後斷網，頁面還在，張數與原因都看得到；剩下的才會再送', async ({ page, context }) => {
  await page.goto('/inbox/drafts');
  page.on('dialog', (d) => d.accept());
  const button = page.getByRole('button', { name: /^一鍵確認/ });
  const total = Number(/\d+/.exec((await button.textContent()) ?? '')?.[0]);
  const sent: string[][] = [];
  await page.route('**/api/drafts/batch-confirm', async (route) => {
    const { ids } = route.request().postDataJSON() as { ids: string[] };
    sent.push(ids);
    if (sent.length === 2) {
      await context.setOffline(true);
      return route.abort('internetdisconnected');
    }
    await route.fulfill({
      json: { ok: true, data: { confirmed: ids.length, failed: 0, results: ids.map((id) => ({ id, status: 'confirmed' })) } },
    });
  });
  await button.click();
  await expect(page.getByText('已確認 50 張')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: NETWORK })).toBeVisible();
  await page.waitForTimeout(1000); // 等一下，確定頁面沒有被換掉
  await expect(page.getByRole('button', { name: `一鍵確認 ${total - 50} 張` })).toBeEnabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: `一鍵確認 ${total - 50} 張` }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toEqual(sent[1]);
});

test('批次確認：斷網有提示；第二批失敗時，已確認的張數與原因都看得到', async ({ page, context }) => {
  await page.goto('/inbox/drafts');
  page.on('dialog', (d) => d.accept());
  const button = page.getByRole('button', { name: /^一鍵確認/ });
  await context.setOffline(true);
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: NETWORK })).toBeVisible();
  await expect(button).toBeEnabled();
  await context.setOffline(false);

  // 第一批 50 張成功，第二批斷線
  const total = Number(/\d+/.exec((await button.textContent()) ?? '')?.[0]);
  expect(total).toBeGreaterThan(50);
  let sent = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/drafts/batch-confirm', async (route) => {
    sent += 1;
    if (sent > 1) return route.abort('connectionreset');
    await hold;
    await route.continue();
  });
  await button.click();
  await expect(page.getByRole('button', { name: '確認中…' })).toBeDisabled();
  release();
  await expect(page.getByText('已確認 50 張')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: NETWORK })).toBeVisible();
  await expect(page.getByRole('button', { name: `一鍵確認 ${total - 50} 張` })).toBeEnabled();
  expect(sent).toBe(2);
});

test('上傳照片時斷網：頁面還在，看得到失敗原因', async ({ page, context }) => {
  await page.goto('/inbox/drafts');
  await expect(page.getByRole('button', { name: '上傳收據', exact: true })).toBeEnabled();
  await context.setOffline(true);
  await page.locator('input[type="file"]').last().setInputFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') });
  await expect(page.getByText(/0 張成功、1 張失敗/)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByText(/0 張成功、1 張失敗/)).toBeVisible();
});

test('立即同步：送出中鎖住並顯示同步中，斷網顯示中文', async ({ page, context }) => {
  await page.goto('/settings/drive');
  let sent = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/drive/sync-now', async (route) => {
    sent += 1;
    await hold;
    await route.fulfill({ json: { ok: true, data: { processed: 1, failed: 0, skipped: 0 } } });
  });
  await page.getByRole('button', { name: '立即同步' }).dblclick();
  await expect(page.getByRole('button', { name: '同步中…' })).toBeDisabled();
  release();
  await expect(page.getByText('處理 1 張、失敗 0 張、略過 0 張')).toBeVisible();
  expect(sent).toBe(1);
  await page.unroute('**/api/drive/sync-now'); // 假回應不受斷網影響，要先拿掉
  await expect(page.getByRole('button', { name: '立即同步' })).toBeEnabled();
  await context.setOffline(true);
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.getByText(NETWORK)).toBeVisible();
});

test('解除 Drive 連結：伺服器失敗或斷網都有提示、連結還在；成功後才變成未連結', async ({ page, context }) => {
  await page.goto('/settings/drive');
  page.on('dialog', (d) => d.accept());
  const disconnect = page.getByRole('button', { name: '解除連結' });
  await page.route('**/api/drive/disconnect', (route) =>
    route.fulfill({ status: 500, json: { ok: false, error: { code: 'INTERNAL_ERROR', message: '伺服器錯誤' } } }), { times: 1 });
  await disconnect.click();
  await expect(page.getByRole('alert').filter({ hasText: '伺服器錯誤' })).toBeVisible();
  await context.setOffline(true);
  await disconnect.click();
  await expect(page.getByRole('alert').filter({ hasText: NETWORK })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('Google Drive 已連結')).toBeVisible();
  let release = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/drive/disconnect', async (route) => {
    await hold;
    await route.continue();
  });
  await disconnect.click();
  await expect(page.getByRole('button', { name: '處理中...' })).toBeDisabled();
  release();
  const connect = page.getByRole('button', { name: '同意並連結 Google Drive' });
  await expect(connect).toBeVisible();

  // 解除之後同一頁換成「連結」按鈕
  await page.route('**/api/drive/connect', (route) =>
    route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }), { times: 1 });
  await connect.click();
  await expect(page.getByRole('alert').filter({ hasText: '502' })).toBeVisible();
  let sent = 0;
  await page.route('**/api/drive/connect', async (route) => {
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.abort('connectionreset');
  });
  await connect.dblclick();
  await expect(page.getByRole('alert').filter({ hasText: NETWORK })).toBeVisible();
  expect(sent).toBe(1);
});

test.describe('有照片正在辨識', () => {
  test.use({ storageState: 'tests/e2e/.auth/drive-paused.json' });
  test('網路正常時會一直自動更新，舊 iPhone（沒有 AbortSignal.timeout）也一樣', async ({ page }) => {
    await page.addInitScript(() => { delete (AbortSignal as { timeout?: unknown }).timeout; });
    await page.goto('/inbox/drafts');
    await expect(page.getByText('正在辨識 1 張單據')).toBeVisible();
    await page.waitForRequest((req) => new URL(req.url()).pathname === '/inbox/drafts' && req.url().includes('_rsc='), { timeout: 12_000 });
  });
  test('收件匣每 5 秒自動更新：斷網時不會整頁換掉', async ({ page, context }) => {
    await page.goto('/inbox/drafts');
    await expect(page.getByText('正在辨識 1 張單據')).toBeVisible();
    await context.setOffline(true);
    await page.waitForTimeout(7000);
    await expect(page.getByText('正在辨識 1 張單據')).toBeVisible();
  });
});
