import { describe, it, expect } from 'vitest';
import { renderAuditDiff, actionLabel } from '../po/audit-renderer';

describe('actionLabel', () => {
  it.each([
    ['PURCHASE_ORDER_UPDATED', '修改進貨單'],
    ['PURCHASE_ORDER_VOIDED', '作廢進貨單'],
    ['PAYMENT_CREATED', '新增付款'],
    ['PAYMENT_DELETED', '刪除付款'],
    ['UNKNOWN', 'UNKNOWN'],
  ])('%s → %s', (action, label) => {
    expect(actionLabel(action)).toBe(label);
  });
});

describe('renderAuditDiff', () => {
  describe('PURCHASE_ORDER_UPDATED (before/after)', () => {
    it('notes：null → 字串', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { notes: null },
        after: { notes: '加急' },
      });
      expect(out).toHaveLength(1);
      expect(out[0].label).toBe('備註');
      expect(out[0].text).toMatch(/\(空\).*加急/);
    });

    it('dueDate：日期格式化', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { dueDate: '2026-05-30' },
        after: { dueDate: '2026-06-15' },
      });
      expect(out[0].label).toBe('到期日');
      expect(out[0].text).toMatch(/從.*改為/);
    });

    it('total：金額格式化', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { total: '1000' },
        after: { total: '1500' },
      });
      expect(out[0].label).toBe('總額');
      expect(out[0].text).toMatch(/\$1,000\.00/);
      expect(out[0].text).toMatch(/\$1,500\.00/);
    });

    it('status：DRAFT → CONFIRMED', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { status: 'DRAFT' },
        after: { status: 'CONFIRMED' },
      });
      expect(out[0].text).toBe('從 草稿 改為 已確認');
    });

    it('itemsCount：「明細從 N 項改為 M 項」', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { itemsCount: 2 },
        after: { itemsCount: 3 },
      });
      expect(out).toEqual([{ label: '進貨明細', text: '從 2 項改為 3 項' }]);
    });

    it('itemsCount before 為 undefined → 顯示 0', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: {},
        after: { itemsCount: 3 },
      });
      expect(out[0].text).toBe('從 0 項改為 3 項');
    });

    it('未知欄位用原始 key', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { someField: 'a' },
        after: { someField: 'b' },
      });
      expect(out[0].label).toBe('someField');
    });

    it('boolean 顯示「是 / 否」', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { taxIncluded: false },
        after: { taxIncluded: true },
      });
      expect(out[0].text).toBe('從 否 改為 是');
    });

    it('paymentTermType：使用 i18n', () => {
      const out = renderAuditDiff('PURCHASE_ORDER_UPDATED', {
        before: { paymentTermType: 'CASH' },
        after: { paymentTermType: 'EOM_NET_DAYS' },
      });
      expect(out[0].text).toContain('現金');
      expect(out[0].text).toContain('月結');
    });
  });

  describe('PAYMENT_CREATED', () => {
    it('扁平 amount', () => {
      const out = renderAuditDiff('PAYMENT_CREATED', { amount: '300' });
      expect(out).toHaveLength(1);
      expect(out[0].label).toBe('付款金額');
      expect(out[0].text).toMatch(/\$300\.00/);
    });
    it('batchPost 標記', () => {
      const out = renderAuditDiff('PAYMENT_CREATED', {
        amount: '500',
        batchPost: true,
      });
      expect(out.some((c) => c.label === '來源' && c.text === '批次過帳')).toBe(true);
    });
  });

  describe('PAYMENT_DELETED', () => {
    it('扁平 deleted.amount', () => {
      const out = renderAuditDiff('PAYMENT_DELETED', {
        deleted: { amount: '300' },
      });
      expect(out[0].label).toBe('已刪除付款');
      expect(out[0].text).toMatch(/\$300\.00/);
    });
    it('沒 deleted.amount → 空陣列', () => {
      const out = renderAuditDiff('PAYMENT_DELETED', { deleted: {} });
      expect(out).toEqual([]);
    });
  });

  describe('容錯', () => {
    it('null diff → 空陣列', () => {
      expect(renderAuditDiff('PURCHASE_ORDER_UPDATED', null)).toEqual([]);
    });
    it('undefined diff → 空陣列', () => {
      expect(renderAuditDiff('PURCHASE_ORDER_UPDATED', undefined)).toEqual([]);
    });
    it('未知 action → 空陣列', () => {
      expect(renderAuditDiff('UNKNOWN', { x: 1 })).toEqual([]);
    });
  });
});
