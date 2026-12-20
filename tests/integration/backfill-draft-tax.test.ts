/** migration 20261220020000：直接執行 migration.sql，確認只補正該補的草稿，而且補完後確認金額 = 草稿金額。 */
import { vi } from 'vitest';
vi.mock('@/lib/env', () => ({ env: new Proxy({}, { get: (_t, k: string) => process.env[k] ?? '' }) }));

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { confirmDraft } from '@/lib/po/confirm-draft';
import { createSupplier, createUser } from './helpers';

const SQL = readFileSync(
  path.join(__dirname, '../../prisma/migrations/20261220020000_backfill_ocr_draft_tax_included/migration.sql'),
  'utf8',
);

it('只補正含稅的辨識草稿', async () => {
  const user = await createUser();
  const supplier = await createSupplier(user.id, { name: 'S' });
  const mk = async (name: string, faceTotal: number | null | undefined, over: Partial<Prisma.PurchaseOrderUncheckedCreateInput> = {}) => {
    const po = await prisma.purchaseOrder.create({
      data: {
        userId: user.id, supplierId: supplier.id, orderNumber: name, status: 'PENDING_REVIEW', sourceType: 'OCR',
        orderDate: new Date('2026-12-01'), dueDate: new Date('2026-12-01'),
        subtotal: 1000, taxAmount: 0, total: 1000, taxRate: '0.05', taxIncluded: false,
        items: { create: [{ itemName: 'x', unit: '', quantity: 1, unitPrice: 1000, amount: 1000 }] },
        ...(faceTotal === undefined ? {} : {
          attachments: { create: [{ userId: user.id, fileName: 'a', mimeType: 'image/jpeg', fileSize: 1, fileHash: name, storageKey: name, ocrResult: { total: faceTotal } }] },
        }),
        ...over,
      },
    });
    return po.id;
  };
  const fix = {
    含稅: await mk('含稅', 1000),
    沒讀到總額: await mk('沒讀到總額', null),
    沒有附件: await mk('沒有附件', undefined),
    雲端硬碟: await mk('雲端硬碟', 1000, { sourceType: 'DRIVE_AUTO' }),
  };
  const keep = {
    外加稅但稅額沒讀到: await mk('外加', 1050),
    使用者編輯過: await mk('編輯過', 1000, { taxAmount: 50, total: 1050 }),
    免稅: await mk('免稅', 1000, { taxRate: 0 }),
    手動草稿: await mk('手動', undefined, { sourceType: 'MANUAL', status: 'DRAFT' }),
    已確認: await mk('已確認', 1000, { status: 'CONFIRMED' }),
    已捨棄: await mk('已捨棄', 1000, { discardedAt: new Date() }),
  };

  const changed = async () => prisma.$executeRawUnsafe(SQL);
  expect(await changed()).toBe(Object.keys(fix).length);
  expect(await changed()).toBe(0); // 可重複執行

  const flag = async (id: string) => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id } })).taxIncluded;
  for (const [name, id] of Object.entries(fix)) {
    expect({ name, taxIncluded: await flag(id) }).toEqual({ name, taxIncluded: true });
    expect({ name, ...(await confirmDraft({ userId: user.id, poId: id })) }).toMatchObject({ name, ok: true, total: '1000.00' });
  }
  for (const [name, id] of Object.entries(keep)) expect({ name, taxIncluded: await flag(id) }).toEqual({ name, taxIncluded: false });
  // 沒補的那張，確認後等於票面總額
  expect(await confirmDraft({ userId: user.id, poId: keep.外加稅但稅額沒讀到 })).toMatchObject({ ok: true, total: '1050.00' });
});
