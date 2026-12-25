/** 進貨單表單：填到一半的資料不能讓整頁壞掉；送出失敗的原因，手機上一定看得到。 */
import { expect, test, type Page } from '@playwright/test';
import { openPoForm } from './open-po-form';

test.use({ storageState: 'tests/e2e/.auth/inbox.json' });

const PHONE = { width: 390, height: 700 };

/** 按鈕在最上面、提示在最下面：連按兩次、錯誤一樣，兩次都要自己捲到看得見 */
async function expectErrorShownTwice(page: Page, button: string, message: string) {
  const error = page.getByRole('alert').getByText(message);
  const submit = page.getByRole('button', { name: button, exact: true });
  for (const time of ['第一次', '第二次']) {
    await submit.scrollIntoViewIfNeeded(); // 捲動的是內容區，不是整個視窗，window.scrollTo 沒有作用
    await expect(error, `${time}按之前，提示要在畫面外，不然測不到`).not.toBeInViewport();
    await submit.click();
    await expect(error, `${time}按之後`).toBeInViewport();
  }
}

test('新增：清空進貨日期、天數誤貼成電話，整頁都不會壞掉，填回來會重算到期日', async ({ page }) => {
  await openPoForm(page);
  await page.getByLabel('第 1 列品名 / 規格').fill('高麗菜');
  await page.getByLabel('本單付款條件').selectOption('NET_DAYS');
  await page.getByLabel('天數').fill('912345678');
  await expect(page.getByLabel('第 1 列品名 / 規格')).toHaveValue('高麗菜');
  await page.getByLabel('天數').fill('30');
  await page.getByLabel('進貨日期').fill('');
  await expect(page.getByLabel('到期日', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('第 1 列品名 / 規格')).toHaveValue('高麗菜');
  await page.getByLabel('進貨日期').fill('2026-12-01');
  await expect(page.getByLabel('到期日', { exact: true })).toHaveValue('2026-12-31');
});

test('編輯：清空進貨日期，還沒存的修改都在；按儲存會說明原因', async ({ page }) => {
  const created = await page.request.post('/api/purchase-orders', {
    data: {
      supplierName: '清空日期商行',
      orderDate: '2026-12-01',
      taxRate: '0',
      asDraft: true,
      items: [{ itemName: '高麗菜', unit: '斤', quantity: '1', unitPrice: '100' }],
    },
  });
  const { id } = (await created.json()).data;
  await page.setViewportSize(PHONE);
  await openPoForm(page, `/purchase-orders/${id}/edit`);
  await page.getByLabel('第 1 列單價').fill('250');
  await page.getByLabel('進貨日期').fill('');
  await expect(page.getByLabel('第 1 列單價')).toHaveValue('250');
  await expectErrorShownTwice(page, '儲存修改', '日期格式 YYYY-MM-DD，且必須是存在的日期');
  await page.getByLabel('進貨日期').fill('2026-12-02');
  await page.getByRole('button', { name: '儲存修改', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/purchase-orders/${id}$`));
  const saved = (await (await page.request.get(`/api/purchase-orders/${id}`)).json()).data;
  expect([saved.orderDate.slice(0, 10), Number(saved.items[0].unitPrice)]).toEqual(['2026-12-02', 250]);
});

test('新增：同一個錯誤再出現一次，一樣會捲到看得見的地方', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openPoForm(page);
  await expectErrorShownTwice(page, '確認建立', '請輸入供應商名稱');
});
