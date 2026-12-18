import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import { sumInitialPayments } from '../po/initial-payments';

describe('sumInitialPayments', () => {
  it('undefined / 空陣列回 0', () => {
    expect(sumInitialPayments(undefined).total.toFixed(2)).toBe('0.00');
    expect(sumInitialPayments([]).total.toFixed(2)).toBe('0.00');
  });

  it('多筆 Decimal 累加無浮點誤差（這是用 parseFloat 會出錯的經典案例）', () => {
    const payments = [
      { amount: '0.1' },
      { amount: '0.2' },
      { amount: '0.3' },
    ];
    // parseFloat 累加會得到 0.6000000000000001
    const result = sumInitialPayments(payments);
    expect(result.total.toFixed(2)).toBe('0.60');
    expect(result.total.eq(new Decimal('0.6'))).toBe(true);
  });

  it('跳過金額 <= 0 的項目', () => {
    const payments = [
      { amount: '100.00' },
      { amount: '0' },
      { amount: '-50' },
      { amount: '50.00' },
    ];
    const result = sumInitialPayments(payments);
    expect(result.total.toFixed(2)).toBe('150.00');
    expect(result.accepted).toHaveLength(2);
    expect(result.accepted[0].amount).toBe('100.00');
    expect(result.accepted[1].amount).toBe('50.00');
  });

  it('保留 Decimal 精度到分（14,2）', () => {
    const payments = [
      { amount: '12345.67' },
      { amount: '99999999.99' },
      { amount: '0.01' },
    ];
    const result = sumInitialPayments(payments);
    expect(result.total.toFixed(2)).toBe('100012345.67');
  });

  it('保留呼叫者額外欄位（給 DB 寫入用）', () => {
    const payments = [
      { amount: '100', clientRequestId: 'a', paymentMethod: '現金' },
      { amount: '50', clientRequestId: 'b', paymentMethod: '匯款' },
    ];
    const result = sumInitialPayments(payments);
    expect(result.accepted[0].clientRequestId).toBe('a');
    expect(result.accepted[1].paymentMethod).toBe('匯款');
  });
});
