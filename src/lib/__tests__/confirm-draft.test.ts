/**
 * 草稿確認的判斷邏輯（不需要 DB）。鎖、並發與真的 SQL 由 tests/integration 驗。
 */
import { vi } from 'vitest';
vi.mock('@/lib/drive/sync', () => ({ PLACEHOLDER_SUPPLIER_NAME: '（OCR 待確認廠商）' }));
const transaction = vi.hoisted(() => vi.fn());
vi.mock('@/lib/scoped-prisma', () => ({ unsafePrisma: { $transaction: transaction } }));

import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { confirmDraft, confirmDraftInTx, confirmDrafts, CONFIRM_DRAFT_ERRORS } from '../po/confirm-draft';

const D = (v: string | number) => new Prisma.Decimal(v);
type Over = Record<string, unknown> & { supplier?: Record<string, unknown> };
const draft = (id: string, over: Over = {}) => ({
  id,
  status: 'PENDING_REVIEW',
  discardedAt: null,
  orderDate: new Date('2026-12-05'),
  dueDate: new Date('2026-12-05'),
  dueDateManual: false,
  paymentTermType: null,
  paymentTermDays: null,
  taxRate: D('0.05'),
  taxIncluded: false,
  items: [{ quantity: D(10), unitPrice: D(100) }],
  ...over,
  supplier: { name: '大成肉品', paymentTermType: 'CASH', paymentTermDays: 0, ...over.supplier },
});

/** lost：UPDATE 時條件已不成立（被別的請求搶先）的單 */
function fakeTx(rows: ReturnType<typeof draft>[], lost: string[] = []) {
  const sql: string[] = [];
  const audits: Array<{ entityId: string; diff: { after: Record<string, string> }; metadata?: unknown }> = [];
  const tx = {
    $queryRaw: async (text: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(text.join('?'));
      if (!text.join('').includes('UPDATE "purchase_orders"')) return [];
      const ids = values.find((v): v is string[] => Array.isArray(v)) ?? [];
      return ids.filter((id) => !lost.includes(id)).map((id) => ({ id }));
    },
    purchaseOrder: {
      findMany: async ({ where }: { where: { id: { in: string[] }; userId: string } }) =>
        where.userId === 'me' ? rows.filter((r) => where.id.in.includes(r.id)) : [],
    },
    auditLog: { createMany: async ({ data }: { data: typeof audits }) => void audits.push(...data) },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, sql, audits };
}
const run = (row: ReturnType<typeof draft>, lost: string[] = []) =>
  confirmDraftInTx(fakeTx([row], lost).tx, { userId: 'me', poId: row.id });
const iso = (r: Awaited<ReturnType<typeof run>>) => (r.ok ? r.dueDate.toISOString().slice(0, 10) : r.code);

beforeEach(() => {
  transaction.mockReset();
});

describe('能不能確認', () => {
  it.each([
    ['已確認過', { status: 'CONFIRMED' }, 'NOT_PENDING_REVIEW'],
    ['手動草稿', { status: 'DRAFT' }, 'NOT_PENDING_REVIEW'],
    ['已捨棄', { discardedAt: new Date() }, 'ALREADY_DISCARDED'],
    ['供應商還沒設定', { supplier: { name: '（OCR 待確認廠商）' } }, 'SUPPLIER_NOT_SET'],
    ['沒有品項', { items: [] }, 'ZERO_TOTAL'],
    ['品項都是 0 元', { items: [{ quantity: D(3), unitPrice: D(0) }] }, 'ZERO_TOTAL'],
    ['折讓後是負數', { items: [{ quantity: D(1), unitPrice: D(-5) }] }, 'ZERO_TOTAL'],
  ] as Array<[string, Over, keyof typeof CONFIRM_DRAFT_ERRORS]>)('%s → %s', async (_n, over, code) => {
    const f = fakeTx([draft('a', over)]);
    expect(await confirmDraftInTx(f.tx, { userId: 'me', poId: 'a' })).toEqual({ ok: false, code });
    expect(f.sql.some((s) => s.includes('UPDATE "purchase_orders"'))).toBe(false); // 不能確認就不可寫入
    expect(f.audits).toEqual([]);
    expect(CONFIRM_DRAFT_ERRORS[code].status).toBe(400);
  });

  it('找不到，或是別人的單 → NOT_FOUND', async () => {
    const { tx } = fakeTx([draft('a')]);
    expect(await confirmDraftInTx(tx, { userId: 'me', poId: 'zzz' })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await confirmDraftInTx(tx, { userId: 'other', poId: 'a' })).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('讀完到寫入之間被搶先 → ALREADY_PROCESSED，且不可寫稽核紀錄', async () => {
    const f = fakeTx([draft('a')], ['a']);
    expect(await confirmDraftInTx(f.tx, { userId: 'me', poId: 'a' })).toEqual({ ok: false, code: 'ALREADY_PROCESSED' });
    expect(f.audits).toEqual([]);
  });

  it('讀資料之前先鎖列', async () => {
    const f = fakeTx([draft('a')]);
    await confirmDraftInTx(f.tx, { userId: 'me', poId: 'a' });
    expect(f.sql[0]).toMatch(/ORDER BY id FOR UPDATE/);
  });
});

describe('確認後的總額與到期日', () => {
  it('總額由品項重算，稅額到元', async () => {
    expect(await run(draft('a', { items: [{ quantity: D(1), unitPrice: D(1234) }] }))).toMatchObject({ ok: true, total: '1296.00' });
    expect(await run(draft('a', { taxIncluded: true }))).toMatchObject({ total: '1000.00' });
  });

  it.each([
    ['供應商月結 30 天', { supplier: { paymentTermType: 'EOM_NET_DAYS', paymentTermDays: 30 } }, '2027-01-30'],
    ['單據自己的條件優先於供應商', { paymentTermType: 'NET_DAYS', paymentTermDays: 7, supplier: { paymentTermType: 'EOM_NET_DAYS', paymentTermDays: 30 } }, '2026-12-12'],
    ['使用者手動設過 → 保留', { dueDateManual: true, dueDate: new Date('2027-03-03'), supplier: { paymentTermType: 'NET_DAYS', paymentTermDays: 7 } }, '2027-03-03'],
    ['自訂條件算不出日期 → 保留原值', { dueDate: new Date('2026-12-20'), supplier: { paymentTermType: 'CUSTOM' } }, '2026-12-20'],
  ] as Array<[string, Over, string]>)('%s', async (_n, over, expected) => {
    expect(iso(await run(draft('a', over)))).toBe(expected);
  });

  it('稽核紀錄寫下前後狀態與來源', async () => {
    const f = fakeTx([draft('a')]);
    await confirmDraftInTx(f.tx, { userId: 'me', poId: 'a', auditMetadata: { via: 'line' } });
    expect(f.audits).toMatchObject([
      { entityId: 'a', diff: { before: { status: 'PENDING_REVIEW' }, after: { status: 'CONFIRMED', total: '1050.00' } }, metadata: { via: 'line' } },
    ]);
  });
});

describe('整批確認', () => {
  it('任意組合：每張的結果都與單獨確認時相同，稽核筆數 = 成功張數', async () => {
    const kind = fc.constantFrom<Over>(
      {}, { status: 'CONFIRMED' }, { discardedAt: new Date(0) }, { items: [] }, { supplier: { name: '（OCR 待確認廠商）' } },
      { supplier: { paymentTermType: 'NET_DAYS', paymentTermDays: 15 } },
    );
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(kind, fc.boolean()), { minLength: 1, maxLength: 12 }), async (specs) => {
        const rows = specs.map(([over], i) => draft(`p${i}`, over));
        const lost = rows.filter((_r, i) => specs[i][1]).map((r) => r.id);
        const f = fakeTx(rows, lost);
        transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(f.tx));
        const batch = await confirmDrafts({ userId: 'me', poIds: rows.map((r) => r.id) });
        for (const r of rows) expect(batch.get(r.id)).toEqual(await run(r, lost));
        expect(f.audits).toHaveLength([...batch.values()].filter((r) => r.ok).length);
      }),
    );
  });

  it('單張確認包在 transaction 裡', async () => {
    transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(fakeTx([draft('a')]).tx));
    expect(await confirmDraft({ userId: 'me', poId: 'a' })).toMatchObject({ ok: true, id: 'a' });
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
