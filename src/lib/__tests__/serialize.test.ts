import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import {
  serializePoAmounts,
  serializeItem,
  serializePayment,
} from '../po/serialize';

describe('serializePoAmounts', () => {
  it('Decimal → 字串（subtotal/taxAmount/total/paidAmount: 2 dp、taxRate: 4 dp）', () => {
    const out = serializePoAmounts({
      subtotal: new Decimal('1000') as any,
      taxAmount: new Decimal('50') as any,
      total: new Decimal('1050') as any,
      paidAmount: new Decimal('300') as any,
      taxRate: new Decimal('0.05') as any,
    });
    expect(out.subtotal).toBe('1000.00');
    expect(out.taxAmount).toBe('50.00');
    expect(out.total).toBe('1050.00');
    expect(out.paidAmount).toBe('300.00');
    expect(out.taxRate).toBe('0.0500');
  });

  it('保留呼叫者其他欄位（spread）', () => {
    const out = serializePoAmounts({
      id: 'po1',
      orderNumber: 'P-001',
      subtotal: new Decimal('100') as any,
      taxAmount: new Decimal('5') as any,
      total: new Decimal('105') as any,
      paidAmount: new Decimal('0') as any,
      taxRate: new Decimal('0.05') as any,
    } as any);
    expect((out as any).id).toBe('po1');
    expect((out as any).orderNumber).toBe('P-001');
  });
});

describe('serializeItem', () => {
  it('quantity 3 dp / unitPrice / amount 2 dp', () => {
    const out = serializeItem({
      id: 'i1',
      itemName: 'X',
      unit: '式',
      quantity: new Decimal('3.5') as any,
      unitPrice: new Decimal('100') as any,
      amount: new Decimal('350') as any,
    } as any);
    expect(out.quantity).toBe('3.500');
    expect(out.unitPrice).toBe('100.00');
    expect(out.amount).toBe('350.00');
  });
});

describe('serializePayment', () => {
  it('amount → 2 dp 字串', () => {
    const out = serializePayment({
      id: 'p1',
      amount: new Decimal('300') as any,
    } as any);
    expect(out.amount).toBe('300.00');
  });
});
