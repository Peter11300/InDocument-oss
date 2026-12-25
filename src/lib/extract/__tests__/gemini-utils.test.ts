import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as app from '../gemini-utils';
import * as pkg from '../../../../packages/tw-einvoice-vision/src/gemini-utils';

// 主程式與子套件各有一份，兩份都要驗
describe.each([['主程式', app], ['tw-einvoice-vision', pkg]] as const)('withTimeout（%s）', (_name, { withTimeout }) => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('時限內成功或失敗 → 原樣往外傳，計時器要清掉（不然每辨識一張就留一個 30 秒的）', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 30_000)).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
    await expect(withTimeout(Promise.reject(new Error('boom')), 30_000)).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('超時 → 失敗並寫明是哪個動作', async () => {
    const result = expect(withTimeout(new Promise(() => {}), 1000, '辨識')).rejects.toThrow('辨識 timeout after 1000ms');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });
});
