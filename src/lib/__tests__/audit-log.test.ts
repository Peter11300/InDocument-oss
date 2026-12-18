import { describe, it, expect, vi } from 'vitest';
import { writeAuditLog } from '../audit-log';

function makeMockTx() {
  return {
    auditLog: { create: vi.fn(async () => ({})) },
  } as any;
}

describe('writeAuditLog', () => {
  it('呼叫 tx.auditLog.create 並 forward 所有欄位', async () => {
    const tx = makeMockTx();
    await writeAuditLog(tx, {
      userId: 'usr_1',
      action: 'PAYMENT_CREATED',
      entityType: 'Payment',
      entityId: 'pay_1',
      diff: { amount: '300' },
      metadata: { ip: '1.2.3.4' },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'usr_1',
        action: 'PAYMENT_CREATED',
        entityType: 'Payment',
        entityId: 'pay_1',
        diff: { amount: '300' },
        metadata: { ip: '1.2.3.4' },
      },
    });
  });

  it('diff / metadata 可選', async () => {
    const tx = makeMockTx();
    await writeAuditLog(tx, {
      userId: 'usr_1',
      action: 'PURCHASE_ORDER_VOIDED',
      entityType: 'PurchaseOrder',
      entityId: 'po_1',
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'usr_1',
        action: 'PURCHASE_ORDER_VOIDED',
        entityType: 'PurchaseOrder',
        entityId: 'po_1',
        diff: undefined,
        metadata: undefined,
      },
    });
  });
});
