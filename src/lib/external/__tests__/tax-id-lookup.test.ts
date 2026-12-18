/**
 * tax-id-lookup unit tests — mock fetch，驗證 API 解析、cache、fallback 路徑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupTaxId, _clearCacheForTesting } from '../tax-id-lookup';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  _clearCacheForTesting();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function mockResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return Promise.resolve({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: () => Promise.resolve(body),
  } as Response);
}

const VALID_TAX_ID = '12345675'; // 通過 checksum

describe('lookupTaxId', () => {
  it('統編格式不對 → 不打 API、回 null', async () => {
    const r = await lookupTaxId('1234567'); // 7 碼
    expect(r).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('公司登記找到 → 回 source=company', async () => {
    fetchMock.mockReturnValueOnce(
      mockResponse([
        {
          Business_Accounting_NO: VALID_TAX_ID,
          Company_Name: '測試股份有限公司',
          Responsible_Name: '王老闆',
          Company_Location: '台北市信義區...',
          Company_Status_Desc: '核准設立',
          Capital_Stock_Amount: '5000000',
          Company_Setup_Date: '1100315', // 民國 110 年 3 月 15 日 → 2021-03-15
        },
      ]),
    );

    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r).not.toBeNull();
    expect(r?.source).toBe('company');
    expect(r?.name).toBe('測試股份有限公司');
    expect(r?.responsibleName).toBe('王老闆');
    expect(r?.address).toBe('台北市信義區...');
    expect(r?.capital).toBe(5000000);
    expect(r?.setupDate).toBe('2021-03-15');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('公司查不到 → 自動 fallback 商業登記', async () => {
    // 公司 API empty
    fetchMock.mockReturnValueOnce(mockResponse([]));
    // 商業 API 有
    fetchMock.mockReturnValueOnce(
      mockResponse([
        {
          Business_Accounting_NO: VALID_TAX_ID,
          Business_Name: '阿明小吃',
          Responsible_Name: '陳阿明',
          Business_Address: '台中市北區...',
          Business_Current_Status: '營業中',
          Capital_Amount: '50000',
          Register_Date: '1080620', // 民國 108 年 6 月 20 日
        },
      ]),
    );

    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r?.source).toBe('business');
    expect(r?.name).toBe('阿明小吃');
    expect(r?.responsibleName).toBe('陳阿明');
    expect(r?.setupDate).toBe('2019-06-20');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('兩個 API 都查不到 → 回 null（也會 cache 避免重複打）', async () => {
    fetchMock.mockReturnValue(mockResponse([]));

    const r1 = await lookupTaxId(VALID_TAX_ID);
    expect(r1).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2); // 公司 + 商業 各打一次

    const r2 = await lookupTaxId(VALID_TAX_ID);
    expect(r2).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2); // 第二次完全 cache hit
  });

  it('cache hit：第二次查同 taxId 不重打 API', async () => {
    fetchMock.mockReturnValueOnce(
      mockResponse([{ Business_Accounting_NO: VALID_TAX_ID, Company_Name: '快取測試' }]),
    );

    await lookupTaxId(VALID_TAX_ID);
    await lookupTaxId(VALID_TAX_ID);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('上游 5xx → retry 1 次後仍失敗 → 回 null（與「找不到」共用 fallback UX）', async () => {
    fetchMock.mockReturnValue(
      Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve(null) } as Response),
    );

    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r).toBeNull();
    // 公司 API 兩次 attempt + 商業 API 兩次 attempt
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('上游 timeout / 連線錯 → 也回 null，不擲錯', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'));
    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r).toBeNull();
  });

  it('民國年欄位空 → setupDate=null', async () => {
    fetchMock.mockReturnValueOnce(
      mockResponse([{ Business_Accounting_NO: VALID_TAX_ID, Company_Name: 'X', Company_Setup_Date: null }]),
    );
    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r?.setupDate).toBeNull();
  });

  it('資本額含逗號 → 正確 parse 成 number', async () => {
    fetchMock.mockReturnValueOnce(
      mockResponse([
        {
          Business_Accounting_NO: VALID_TAX_ID,
          Company_Name: 'X',
          Capital_Stock_Amount: '1,500,000',
        },
      ]),
    );
    const r = await lookupTaxId(VALID_TAX_ID);
    expect(r?.capital).toBe(1500000);
  });
});
