import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPurchaseOrderSchema } from '@/lib/schemas/purchase-order';
import { fromZod } from '../response';
import { apiSend, errorMessage, responseError, serverReachable } from '../client';

const ORDER = {
  supplierName: '甲',
  orderDate: '2026-12-01',
  items: [{ itemName: '高麗菜', unit: '斤', quantity: '1', unitPrice: '100' }],
};
const zodJson = async (body: unknown) => {
  const r = createPurchaseOrderSchema.safeParse(body);
  if (r.success) throw new Error('這筆應該要驗證失敗');
  return fromZod(r.error).json();
};
const reply = (body: unknown, status = 200) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
const offline = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

afterEach(() => vi.unstubAllGlobals());

describe('responseError：使用者要看得到真正的原因', () => {
  it('欄位、陣列裡的欄位，中文說明都取得到', async () => {
    expect(responseError(await zodJson({ ...ORDER, orderDate: '' }), 400)).toContain('日期格式');
    expect(responseError(await zodJson({ ...ORDER, items: [{ ...ORDER.items[0], quantity: '-1' }] }), 400)).toContain('數量必須為非負數');
  });

  it('zod 內建的英文訊息不拿給使用者看', async () => {
    expect(responseError(await zodJson({}), 400)).toMatch(/^[^a-zA-Z]+$/);
  });

  it('不是 JSON 的錯誤頁（502）也有話可說', () => {
    expect(responseError(null, 502)).toContain('502');
  });
});

describe('apiSend', () => {
  it('成功回 data；失敗丟出伺服器的說明；斷線丟出看得懂的網路錯誤', async () => {
    reply({ ok: true, data: { id: '1' } });
    expect(await apiSend('/x', 'POST', {})).toEqual({ id: '1' });
    reply({ ok: false, error: { code: 'CONFLICT', message: '這個名稱已經存在' } }, 409);
    await expect(apiSend('/x')).rejects.toThrow('這個名稱已經存在');
    offline();
    expect(errorMessage(await apiSend('/x').catch((e: unknown) => e))).toBe('網路連線失敗，請稍後再試');
  });
});

describe('serverReachable：失敗後要不要重新整理', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('伺服器正常 → true；回錯誤或斷網 → false；計時器都要清掉', async () => {
    reply({ ok: true });
    expect(await serverReachable()).toBe(true);
    reply({ ok: false }, 503);
    expect(await serverReachable()).toBe(false);
    offline();
    expect(await serverReachable()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('連得上但一直不回 → 5 秒後當成連不到', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))));
    const result = serverReachable();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(false);
  });
});
