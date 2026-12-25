import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 守門：CI 要 E2E 全過，會偶發紅的寫法不准再寫。
const E2E = join(__dirname, '../../../tests/e2e');
const RULES = [
  {
    // 畫面外會短暫多一份表單，馬上填會找到兩個欄位
    name: '打開進貨單表單用 openPoForm()，不直接 goto',
    bad: /goto\(\s*['"`]\/purchase-orders\/(new|[^'"`\s]+\/edit)\b/,
    caught: ["await page.goto('/purchase-orders/new');", 'await page.goto(`/purchase-orders/${order.data.id}/edit`);'],
    allowed: ["await page.goto('/purchase-orders?tab=draft');"],
  },
  {
    // 撞上伺服器關掉閒置連線，請求送不到
    name: '攔下請求再轉送用 route.fetch(IDLE_SAFE)',
    bad: /route\.fetch\(\s*\)/,
    caught: ['const response = await route.fetch();'],
    allowed: ['await route.fetch(IDLE_SAFE);'],
  },
];

describe.each(RULES)('E2E：$name', ({ bad, caught, allowed }) => {
  it('規則本身沒失效', () => {
    expect(caught.filter((s) => !bad.test(s))).toEqual([]);
    expect(allowed.filter((s) => bad.test(s))).toEqual([]);
  });

  it('現有的測試都沒有違反', () => {
    const specs = readdirSync(E2E).filter((f) => f.endsWith('.spec.ts'));
    expect(specs.length).toBeGreaterThan(10);
    const offenders = specs.flatMap((f) =>
      readFileSync(join(E2E, f), 'utf8').split('\n').flatMap((line, i) => (bad.test(line) ? [`${f}:${i + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
