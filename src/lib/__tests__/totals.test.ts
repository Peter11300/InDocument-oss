import { describe, it, expect } from 'vitest';
import { computePurchaseOrderTotals } from '../po/totals';

describe('computePurchaseOrderTotals (wrapper)', () => {
  it('未稅單價 5%', () => {
    const r = computePurchaseOrderTotals({
      items: [{ quantity: '10', unitPrice: '100' }],
      taxRate: '0.05',
      taxIncluded: false,
    });
    expect(r.total).toBe('1050.00');
  });

  it('含稅單價反推', () => {
    const r = computePurchaseOrderTotals({
      items: [{ quantity: '1', unitPrice: '1050' }],
      taxRate: '0.05',
      taxIncluded: true,
    });
    expect(r.subtotal).toBe('1000.00');
  });

  it('與 calculatePurchaseOrder 結果一致（zero tax）', () => {
    const r = computePurchaseOrderTotals({
      items: [{ quantity: '5', unitPrice: '200' }],
      taxRate: 0,
      taxIncluded: false,
    });
    expect(r.taxAmount).toBe('0.00');
    expect(r.total).toBe('1000.00');
  });
});
