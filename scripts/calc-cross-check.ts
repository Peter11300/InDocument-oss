/**
 * T4 採納：金額計算對拍腳本。
 * 5 張真實單據樣本 vs 預期值（人工以 Excel 算過後填入）。
 *
 * 執行：npx tsx scripts/calc-cross-check.ts
 */

import { calculatePurchaseOrder } from '../src/lib/calculations';

type Sample = {
  label: string;
  input: Parameters<typeof calculatePurchaseOrder>[0];
  expected: { subtotal: string; taxAmount: string; total: string };
};

const samples: Sample[] = [
  {
    label: '阿明食材行 — 5 種青菜，5% 外加稅',
    input: {
      taxRate: '0.05',
      taxIncluded: false,
      items: [
        { quantity: '10', unitPrice: '50.00' },   // 500
        { quantity: '5',  unitPrice: '120.00' },  // 600
        { quantity: '8',  unitPrice: '35.50' },   // 284
        { quantity: '3',  unitPrice: '180.00' },  // 540
        { quantity: '12', unitPrice: '25.00' },   // 300
      ],
    },
    // subtotal 2224；tax 111.20；total 2335.20
    expected: { subtotal: '2224.00', taxAmount: '111.20', total: '2335.20' },
  },
  {
    label: '中油瓦斯 — 含稅一筆',
    input: {
      taxRate: '0.05',
      taxIncluded: true,
      items: [{ quantity: '1', unitPrice: '2100.00' }],
    },
    // 含稅 2100，未稅 = 2100 / 1.05 = 2000
    expected: { subtotal: '2000.00', taxAmount: '100.00', total: '2100.00' },
  },
  {
    label: '台啤酒商 — 整數箱數，逾期會用',
    input: {
      taxRate: '0.05',
      taxIncluded: false,
      items: [
        { quantity: '24', unitPrice: '480.00' },
        { quantity: '12', unitPrice: '720.00' },
      ],
    },
    // 24*480=11520, 12*720=8640, sub=20160, tax=1008, total=21168
    expected: { subtotal: '20160.00', taxAmount: '1008.00', total: '21168.00' },
  },
  {
    label: '日日雜貨 — 小數量',
    input: {
      taxRate: '0.05',
      taxIncluded: false,
      items: [
        { quantity: '2.5', unitPrice: '188.00' },  // 470.00
        { quantity: '1.5', unitPrice: '99.00' },   // 148.50
      ],
    },
    // sub 618.50；tax 30.925 → round half up → 30.93；total 649.43
    expected: { subtotal: '618.50', taxAmount: '30.93', total: '649.43' },
  },
  {
    label: '紙品行 — 零稅率',
    input: {
      taxRate: '0',
      taxIncluded: false,
      items: [
        { quantity: '50', unitPrice: '12.00' },
        { quantity: '30', unitPrice: '8.50' },
      ],
    },
    // 50*12=600, 30*8.50=255, total=855
    expected: { subtotal: '855.00', taxAmount: '0.00', total: '855.00' },
  },
];

let pass = 0;
let fail = 0;

for (const s of samples) {
  const r = calculatePurchaseOrder(s.input);
  const ok =
    r.subtotal === s.expected.subtotal &&
    r.taxAmount === s.expected.taxAmount &&
    r.total === s.expected.total;
  const mark = ok ? '✅' : '❌';
  console.log(`${mark} ${s.label}`);
  console.log(`   subtotal=${r.subtotal} (期: ${s.expected.subtotal})`);
  console.log(`   tax    =${r.taxAmount} (期: ${s.expected.taxAmount})`);
  console.log(`   total  =${r.total} (期: ${s.expected.total})`);
  if (ok) pass++; else fail++;
}

console.log(`\n結果：${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
