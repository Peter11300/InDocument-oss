/** 新增進貨單的草稿暫存：送出成功要清乾淨，失敗要留著，兩個分頁不互相蓋掉。 */
import { expect, test, type Page } from '@playwright/test';
import { IDLE_SAFE } from './idle-safe';
import { openPoForm } from './open-po-form';

test.use({ storageState: 'tests/e2e/.auth/inbox.json' });

const KEY = 'indocument:new-po:v1';
/** 暫存在 400 毫秒後才寫入；等到一定寫完 */
const AFTER_SAVE_MS = 900;

const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);
// 頁面剛載入時，畫面外會短暫多一份還沒換上來的內容，只看得到的才算
const supplierInput = (page: Page) => page.getByLabel('供應商', { exact: true }).filter({ visible: true });

async function fillOrder(page: Page, supplier: string) {
  await supplierInput(page).fill(supplier);
  await page.keyboard.press('Escape');
  await page.getByLabel('第 1 列品名 / 規格').fill('高麗菜');
  await page.getByLabel('第 1 列數量').fill('1');
  await page.getByLabel('第 1 列單價').fill('100');
}

/** 換頁故意變慢：建單成功到離開頁面之間，表單還在畫面上 */
async function slowNavigation(page: Page) {
  await page.route(/[?&]_rsc=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue().catch(() => {});
  });
}

for (const [button, url] of [['確認建立', /\/payables/], ['儲存草稿', /tab=draft/]] as const) {
  test(`${button}成功後，換頁很慢也不會把草稿寫回來`, async ({ page }) => {
    await openPoForm(page);
    await fillOrder(page, `清草稿 ${button}`);
    await expect.poll(() => stored(page)).toContain('清草稿');
    await slowNavigation(page);
    await page.getByRole('button', { name: button }).click();
    await expect.poll(() => stored(page)).toBeNull();
    // 還沒離開頁面時又打了字，也不能把已經建好的單存回去
    await page.getByLabel('備註').fill('晚到的字').catch(() => {});
    await expect(page).toHaveURL(url);
    await page.waitForTimeout(AFTER_SAVE_MS);
    expect(await stored(page)).toBeNull();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await openPoForm(page);
    await expect(supplierInput(page)).toHaveValue('');
  });
}

test('打完馬上送出（還沒觸發的寫入）：成功後不會補寫', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '馬上送出');
  await slowNavigation(page);
  // 立刻回成功：這時最後打的字還沒寫進暫存，真的伺服器太慢測不到這個空檔
  await page.route('**/api/purchase-orders', (route) => route.fulfill({ status: 201, json: { ok: true, data: {} } }));
  await page.getByLabel('第 1 列單價').fill('200');
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).toHaveURL(/\/payables/);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toBeNull();
});

test('連按兩次只建一張，草稿也清掉', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '連按兩次');
  let sent = 0;
  await page.route('**/api/purchase-orders', async (route) => {
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.getByRole('button', { name: '確認建立' }).dblclick();
  await expect(page).toHaveURL(/\/payables/);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(sent).toBe(1);
  expect(await stored(page)).toBeNull();
});

test('送出失敗：草稿留著、之後改的也有存，重新整理還原後可以再送', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '失敗要留著');
  await page.route('**/api/purchase-orders', (route) => route.abort('connectionreset'), { times: 1 });
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByText('網路連線失敗，請稍後再試')).toBeVisible();
  await page.route('**/api/purchase-orders', (route) =>
    route.fulfill({ status: 500, json: { ok: false, error: { code: 'INTERNAL_ERROR', message: '伺服器錯誤' } } }), { times: 1 });
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByText('伺服器錯誤')).toBeVisible();

  await page.getByLabel('第 1 列單價').fill('250');
  await expect.poll(() => stored(page)).toContain('250');
  await page.reload();
  await expect(supplierInput(page)).toHaveValue('失敗要留著');
  await expect(page.getByLabel('第 1 列單價').filter({ visible: true })).toHaveValue('250');
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).toHaveURL(/\/payables/);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toBeNull();
});

test('兩個分頁填同一張單：一邊送出後，草稿不會被另一邊留住', async ({ page, context }) => {
  await openPoForm(page);
  await fillOrder(page, '同一張單');
  await expect.poll(() => stored(page)).toContain('同一張單');
  const other = await context.newPage();
  await openPoForm(other);
  await expect(supplierInput(other)).toHaveValue('同一張單');
  // 另一頁多打了幾個字，還是同一張單
  await other.getByLabel('備註').filter({ visible: true }).fill('另一頁補的字');
  await expect.poll(() => stored(page)).toContain('另一頁補的字');

  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).toHaveURL(/\/payables/);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toBeNull();
});

test('兩個分頁填不同單：一邊送出，不會弄丟另一邊的草稿', async ({ page, context }) => {
  await openPoForm(page);
  const other = await context.newPage();
  await openPoForm(other);
  await fillOrder(page, '第一張單');
  await expect.poll(() => stored(page)).toContain('第一張單');
  await fillOrder(other, '第二張單');
  await expect.poll(() => stored(page)).toContain('第二張單');

  // 送出超過 400 毫秒才回來，這段時間第一個分頁不能拿自己的內容蓋掉
  await page.route('**/api/purchase-orders', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, AFTER_SAVE_MS));
    await route.continue();
  });
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).toHaveURL(/\/payables/);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toContain('第二張單');
  await other.reload();
  await expect(supplierInput(other)).toHaveValue('第二張單');
});

/** 請求真的送到伺服器、單也建好了，但瀏覽器收不到回應 */
const loseResponse = (page: Page) =>
  page.route('**/api/purchase-orders', async (route) => {
    await route.fetch(IDLE_SAFE);
    await route.abort('connectionreset');
  }, { times: 1 });

const ordersOf = async (page: Page, supplier: string) => {
  const { data } = await (await page.request.get('/api/purchase-orders?pageSize=100')).json();
  return (data.items as { total: string; paidAmount: string; supplier: { name: string } }[])
    .filter((o) => o.supplier.name === supplier)
    .map((o) => `${o.total} 已付 ${o.paidAmount}`)
    .sort();
};

for (const reload of [false, true]) {
  test(`單已建好但回應斷線，${reload ? '重新整理後' : ''}再按一次：不會多一張`, async ({ page }) => {
    const supplier = `回應斷線 ${reload}`;
    await openPoForm(page);
    await fillOrder(page, supplier);
    await loseResponse(page);
    await page.getByRole('button', { name: '確認建立' }).click();
    await expect(page.getByText('網路連線失敗，請稍後再試')).toBeVisible();
    expect(await ordersOf(page, supplier)).toHaveLength(1);

    if (reload) {
      await expect.poll(() => stored(page)).toContain(supplier);
      await page.reload();
      await expect(supplierInput(page)).toHaveValue(supplier);
    }
    await page.getByRole('button', { name: '確認建立' }).click();
    await expect(page.getByText(/先前已經建好（P-\d{8}-\d{3,}），沒有再建一張/)).toBeVisible();
    await expect(page).toHaveURL(/\/payables/);
    expect(await ordersOf(page, supplier)).toHaveLength(1);
    await page.waitForTimeout(AFTER_SAVE_MS);
    expect(await stored(page)).toBeNull();
  });
}

test('單已建好但回應斷線，改了單價再送：說明已建好哪張，可以去看', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '斷線後改價');
  await loseResponse(page);
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByText('網路連線失敗，請稍後再試')).toBeVisible();
  await page.getByLabel('第 1 列單價').fill('250');
  // 手機上按鈕在最上面、提示在最下面，要自己捲過去才看得到
  await page.setViewportSize({ width: 390, height: 700 });
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByRole('alert').getByText(/已經建好進貨單（P-\d{8}-\d{3,}）/)).toBeInViewport();
  await expect(page.getByRole('button', { name: '另外建一張' })).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveURL(/\/new$/);
  expect(await ordersOf(page, '斷線後改價')).toEqual(['105.00 已付 0.00']);

  await page.getByRole('link', { name: '查看那張單' }).click();
  await expect(page).toHaveURL(/\/purchase-orders\/c[a-z0-9]+$/);
  await expect(page.getByText('斷線後改價').filter({ visible: true }).first()).toBeVisible();
});

/** 第一張單已建好但回應斷線，接著改單價再送，停在「已經建好」的提示 */
async function reachAlreadyCreated(page: Page) {
  await loseResponse(page);
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByText('網路連線失敗，請稍後再試')).toBeVisible();
  await page.getByLabel('第 1 列單價').fill('200');
  await expect.poll(() => stored(page)).toContain('"200"');
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page.getByText(/已經建好進貨單/)).toBeVisible();
}

test('其實是另一張單：按「另外建一張」，付款也一起記', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '另外建一張');
  await page.getByRole('button', { name: '新增付款記錄' }).click();
  await page.getByPlaceholder('金額').fill('50');
  await reachAlreadyCreated(page);
  await page.getByRole('button', { name: '另外建一張' }).click();
  await expect(page).toHaveURL(/\/payables/);
  expect(await ordersOf(page, '另外建一張')).toEqual(['105.00 已付 50.00', '210.00 已付 50.00']);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toBeNull();
});

test('「另外建一張」的回應也斷線，重新整理再按：不會多第三張', async ({ page }) => {
  await openPoForm(page);
  await fillOrder(page, '又斷一次');
  await reachAlreadyCreated(page);
  await loseResponse(page);
  await page.getByRole('button', { name: '另外建一張' }).click();
  await expect(page.getByText('網路連線失敗，請稍後再試')).toBeVisible();
  await page.reload();
  await expect(supplierInput(page)).toHaveValue('又斷一次');
  await page.getByRole('button', { name: '確認建立' }).click();
  await expect(page).toHaveURL(/\/payables/);
  expect(await ordersOf(page, '又斷一次')).toEqual(['105.00 已付 0.00', '210.00 已付 0.00']);
  await page.waitForTimeout(AFTER_SAVE_MS);
  expect(await stored(page)).toBeNull();
});
