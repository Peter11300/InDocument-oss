import { describe, it, expect, vi } from 'vitest';
import { nextOrderNumber } from '../po/order-number';

function makeMockTx(lastOrderNumber: string | null) {
  return {
    purchaseOrder: {
      findFirst: vi.fn(async () =>
        lastOrderNumber ? { orderNumber: lastOrderNumber } : null,
      ),
    },
  } as any;
}

describe('nextOrderNumber', () => {
  it('當天第一張：P-YYYYMMDD-001', async () => {
    const tx = makeMockTx(null);
    const r = await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    expect(r).toBe('P-20260505-001');
  });

  it('當天第二張：序號 +1（zero pad 到 3 位）', async () => {
    const tx = makeMockTx('P-20260505-001');
    const r = await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    expect(r).toBe('P-20260505-002');
  });

  it('當天已有 99 張', async () => {
    const tx = makeMockTx('P-20260505-099');
    const r = await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    expect(r).toBe('P-20260505-100');
  });

  it('破百：001 不再 zero pad（保留 3 位以上）', async () => {
    const tx = makeMockTx('P-20260505-999');
    const r = await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    expect(r).toBe('P-20260505-1000');
  });

  it('依 user 範圍查（findFirst where 帶 userId）', async () => {
    const tx = makeMockTx(null);
    await nextOrderNumber(tx, 'usr_specific', '2026-05-05');
    expect(tx.purchaseOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'usr_specific' }),
      }),
    );
  });

  it('依日期前綴查（startsWith）', async () => {
    const tx = makeMockTx(null);
    await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    expect(tx.purchaseOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orderNumber: { startsWith: 'P-20260505-' },
        }),
      }),
    );
  });

  it('orderNumber 格式異常（非數字結尾）→ NaN（理論 bug，實際 server 不會產生）', async () => {
    const tx = makeMockTx('P-20260505-XYZ');
    const r = await nextOrderNumber(tx, 'usr_1', '2026-05-05');
    // parseInt('XYZ') = NaN → 'NaN'。記錄為已知行為；server 不該寫進壞 orderNumber
    expect(r).toBe('P-20260505-NaN');
  });
});
