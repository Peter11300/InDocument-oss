import { describe, it, expect } from 'vitest';
import {
  PAYMENT_METHOD_SUGGESTIONS,
  inferPaymentMethod,
} from '../po/payment-methods';

describe('PAYMENT_METHOD_SUGGESTIONS', () => {
  it('包含台灣常用 7 個選項，順序穩定', () => {
    expect(PAYMENT_METHOD_SUGGESTIONS).toEqual([
      '現金',
      '銀行轉帳',
      '支票',
      '月結支票',
      'LINE Pay',
      '信用卡',
      '其他',
    ]);
  });
});

describe('inferPaymentMethod', () => {
  it('CASH → 現金', () => {
    expect(inferPaymentMethod('CASH')).toBe('現金');
  });
  it('NET_DAYS → 銀行轉帳', () => {
    expect(inferPaymentMethod('NET_DAYS')).toBe('銀行轉帳');
  });
  it('EOM_NET_DAYS → 月結支票', () => {
    expect(inferPaymentMethod('EOM_NET_DAYS')).toBe('月結支票');
  });
  it('CUSTOM → 現金（保守 fallback）', () => {
    expect(inferPaymentMethod('CUSTOM')).toBe('現金');
  });
  it('null → 現金', () => {
    expect(inferPaymentMethod(null)).toBe('現金');
  });
  it('undefined → 現金', () => {
    expect(inferPaymentMethod(undefined)).toBe('現金');
  });
});
