import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 守門：Docker 容器的時區是 UTC，直接用 toLocaleString()、getHours() 顯示時間會少 8 小時。
// 開發機在台灣時，畫面上看不出來。
const SRC = join(__dirname, '../..');
const HELPER = 'lib/i18n/zh-TW.ts';
const LOCAL_TIME =
  /toLocale(Date|Time)String\(|new Date\([^)]*\)\.toLocaleString\(|DateTimeFormat\(|\.get(FullYear|Month|Date|Day|Hours|Minutes|Seconds)\(\)/;

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((p) => p.replace(/\\/g, '/'))
  .filter((p) => /\.tsx?$/.test(p) && !/__tests__|\.test\./.test(p) && p !== HELPER)
  .map((path) => ({ path, lines: readFileSync(join(SRC, path), 'utf8').split('\n') }));

describe('顯示時間守門', () => {
  it('規則本身沒失效', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(LOCAL_TIME.test(readFileSync(join(SRC, HELPER), 'utf8'))).toBe(true);
    expect(LOCAL_TIME.test("new Date(lastSyncAt).toLocaleString('zh-TW')")).toBe(true);
    expect(LOCAL_TIME.test("Number(d.total).toLocaleString('zh-TW')")).toBe(false);
  });

  it('日期時間一律用 formatDate／formatTime／formatDateTime，判斷哪一天用 taiwan-time.ts', () => {
    const offenders = files.flatMap(({ path, lines }) =>
      lines.flatMap((line, i) => (LOCAL_TIME.test(line) ? [`${path}:${i + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
