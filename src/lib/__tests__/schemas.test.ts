import { describe, it, expect } from 'vitest';
import {
  createPurchaseOrderSchema,
  updatePurchaseOrderSchema,
  voidPurchaseOrderSchema,
  listPurchaseOrdersQuerySchema,
  initialPaymentSchema,
  itemInputSchema,
  paymentTermTypeEnum,
} from '../schemas/purchase-order';
import { createPaymentSchema } from '../schemas/payment';
import { createSupplierSchema, paymentTermTypeSchema } from '../schemas/supplier';
import { payablesQuerySchema } from '../schemas/payables';

const cuid = () => 'cl' + 'a'.repeat(23);

describe('createPurchaseOrderSchema', () => {
  const valid = {
    supplierId: cuid(),
    orderDate: '2026-05-05',
    items: [{ itemName: 'X', unit: '式', quantity: '1', unitPrice: '100' }],
  };

  it('happy path', () => {
    const r = createPurchaseOrderSchema.parse(valid);
    expect(r.supplierId).toBe(cuid());
    expect(r.taxRate).toBe('0.05'); // default
    expect(r.taxIncluded).toBe(false);
    expect(r.asDraft).toBe(false);
  });

  it('supplierName 二選一也可', () => {
    const { supplierId, ...rest } = valid;
    const r = createPurchaseOrderSchema.parse({ ...rest, supplierName: '阿里巴巴' });
    expect(r.supplierName).toBe('阿里巴巴');
  });

  it('兩個都沒給 → 失敗', () => {
    const { supplierId, ...rest } = valid;
    expect(() => createPurchaseOrderSchema.parse(rest)).toThrow(
      /必須提供 supplierId 或 supplierName/,
    );
  });

  it('orderDate 格式錯 → 失敗', () => {
    expect(() =>
      createPurchaseOrderSchema.parse({ ...valid, orderDate: '2026/05/05' }),
    ).toThrow();
  });

  it('items 空 → 失敗', () => {
    expect(() =>
      createPurchaseOrderSchema.parse({ ...valid, items: [] }),
    ).toThrow(/至少一個品項/);
  });

  it('paymentTermType 覆寫', () => {
    const r = createPurchaseOrderSchema.parse({
      ...valid,
      paymentTermType: 'EOM_NET_DAYS',
      paymentTermDays: 30,
    });
    expect(r.paymentTermType).toBe('EOM_NET_DAYS');
  });

  it('paymentTermDays 超過 365 → 失敗', () => {
    expect(() =>
      createPurchaseOrderSchema.parse({
        ...valid,
        paymentTermType: 'NET_DAYS',
        paymentTermDays: 999,
      }),
    ).toThrow();
  });

  it('initialPayments：max 20 筆', () => {
    const tooMany = Array.from({ length: 21 }, () => ({
      amount: '100',
      paidAt: '2026-05-05',
      clientRequestId: 'a'.repeat(20),
    }));
    expect(() =>
      createPurchaseOrderSchema.parse({ ...valid, initialPayments: tooMany }),
    ).toThrow();
  });
});

describe('updatePurchaseOrderSchema', () => {
  it('全部欄位可選', () => {
    const r = updatePurchaseOrderSchema.parse({});
    expect(Object.keys(r)).toHaveLength(0);
  });

  it('paymentTermType=null 表示沿用廠商', () => {
    const r = updatePurchaseOrderSchema.parse({ paymentTermType: null, paymentTermDays: null });
    expect(r.paymentTermType).toBeNull();
    expect(r.paymentTermDays).toBeNull();
  });

  it('invoiceNumber=null 也接受', () => {
    const r = updatePurchaseOrderSchema.parse({ invoiceNumber: null });
    expect(r.invoiceNumber).toBeNull();
  });
});

describe('voidPurchaseOrderSchema', () => {
  it('voidedReason 必填', () => {
    expect(() => voidPurchaseOrderSchema.parse({})).toThrow();
  });
  it('confirmDeletePayments 選填', () => {
    const r = voidPurchaseOrderSchema.parse({
      voidedReason: '輸入錯誤',
      confirmDeletePayments: true,
    });
    expect(r.confirmDeletePayments).toBe(true);
  });
});

describe('listPurchaseOrdersQuerySchema', () => {
  it('預設 page=1, pageSize=20', () => {
    const r = listPurchaseOrdersQuerySchema.parse({});
    expect(r.page).toBe(1);
    expect(r.pageSize).toBe(20);
  });
  it('coerce 字串到數字', () => {
    const r = listPurchaseOrdersQuerySchema.parse({ page: '3', pageSize: '50' });
    expect(r.page).toBe(3);
    expect(r.pageSize).toBe(50);
  });
  it('pageSize 超過 100 → 失敗', () => {
    expect(() =>
      listPurchaseOrdersQuerySchema.parse({ pageSize: '101' }),
    ).toThrow();
  });
  it('status enum 限制', () => {
    expect(() =>
      listPurchaseOrdersQuerySchema.parse({ status: 'BOGUS' }),
    ).toThrow();
  });
});

describe('itemInputSchema', () => {
  it('happy path', () => {
    const r = itemInputSchema.parse({
      itemName: 'X',
      unit: '式',
      quantity: '1.500',
      unitPrice: '100.50',
    });
    expect(r.quantity).toBe('1.500');
  });
  it('quantity 4 位小數 → 失敗', () => {
    expect(() =>
      itemInputSchema.parse({
        itemName: 'X',
        unit: '式',
        quantity: '1.5000',
        unitPrice: '100',
      }),
    ).toThrow(/最多 3 位小數/);
  });
  it('unitPrice 3 位小數 → 失敗', () => {
    expect(() =>
      itemInputSchema.parse({
        itemName: 'X',
        unit: '式',
        quantity: '1',
        unitPrice: '1.555',
      }),
    ).toThrow(/最多 2 位小數/);
  });
});

describe('initialPaymentSchema', () => {
  it('clientRequestId 至少 8 字元', () => {
    expect(() =>
      initialPaymentSchema.parse({
        amount: '100',
        paidAt: '2026-05-05',
        clientRequestId: 'short',
      }),
    ).toThrow();
  });
});

describe('paymentTermTypeEnum', () => {
  it('合法 4 個', () => {
    expect(paymentTermTypeEnum.parse('CASH')).toBe('CASH');
    expect(paymentTermTypeEnum.parse('NET_DAYS')).toBe('NET_DAYS');
    expect(paymentTermTypeEnum.parse('EOM_NET_DAYS')).toBe('EOM_NET_DAYS');
    expect(paymentTermTypeEnum.parse('CUSTOM')).toBe('CUSTOM');
  });
  it('其他 → 失敗', () => {
    expect(() => paymentTermTypeEnum.parse('OTHER')).toThrow();
  });
});

describe('createPaymentSchema', () => {
  const valid = {
    purchaseOrderId: cuid(),
    amount: '300.00',
    paidAt: '2026-05-05',
    clientRequestId: 'a'.repeat(20),
  };

  it('happy path', () => {
    const r = createPaymentSchema.parse(valid);
    expect(r.amount).toBe('300.00');
  });

  it('amount 負數 → 失敗', () => {
    expect(() => createPaymentSchema.parse({ ...valid, amount: '-100' })).toThrow();
  });

  it('amount 3 位小數 → 失敗', () => {
    expect(() =>
      createPaymentSchema.parse({ ...valid, amount: '100.555' }),
    ).toThrow();
  });

  it('purchaseOrderId 非 cuid → 失敗', () => {
    expect(() =>
      createPaymentSchema.parse({ ...valid, purchaseOrderId: 'invalid' }),
    ).toThrow();
  });

  it('paidAt 格式錯 → 失敗', () => {
    expect(() =>
      createPaymentSchema.parse({ ...valid, paidAt: '5/5/2026' }),
    ).toThrow();
  });

  it('paymentMethod 超過 50 字 → 失敗', () => {
    expect(() =>
      createPaymentSchema.parse({ ...valid, paymentMethod: 'a'.repeat(51) }),
    ).toThrow();
  });
});

describe('createSupplierSchema', () => {
  it('預設 paymentTermType=CASH, days=0', () => {
    const r = createSupplierSchema.parse({ name: 'X' });
    expect(r.paymentTermType).toBe('CASH');
    expect(r.paymentTermDays).toBe(0);
  });

  it('name 空 → 失敗', () => {
    expect(() => createSupplierSchema.parse({ name: '' })).toThrow();
  });

  it('name 超過 100 → 失敗', () => {
    expect(() =>
      createSupplierSchema.parse({ name: 'a'.repeat(101) }),
    ).toThrow();
  });

  it('paymentTermDays coerce 字串', () => {
    const r = createSupplierSchema.parse({
      name: 'X',
      paymentTermType: 'NET_DAYS',
      paymentTermDays: '30',
    });
    expect(r.paymentTermDays).toBe(30);
  });
});

describe('paymentTermTypeSchema', () => {
  it('合法值', () => {
    expect(paymentTermTypeSchema.parse('CASH')).toBe('CASH');
  });
  it('其他 → 失敗', () => {
    expect(() => paymentTermTypeSchema.parse('OTHER')).toThrow();
  });
});

describe('payablesQuerySchema', () => {
  it('預設 view=due-list', () => {
    const r = payablesQuerySchema.parse({});
    expect(r.view).toBe('due-list');
  });
  it('合法 4 個 view', () => {
    for (const v of ['due-list', 'monthly', 'by-supplier', 'aging']) {
      expect(payablesQuerySchema.parse({ view: v }).view).toBe(v);
    }
  });
  it('其他 view → 失敗', () => {
    expect(() => payablesQuerySchema.parse({ view: 'unknown' })).toThrow();
  });
});
