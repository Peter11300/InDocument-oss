import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 守門（2026-12-14 使用者要求，各系統同一條規則）：「打字就查」的搜尋框一律用 SearchInput。
// 直接寫 <input>，注音還沒選字就被拿去查；值晚一步才繞回來時還會打斷組字，「後壁」變「ㄏㄏㄡ後後ㄅ後壁」。
const SRC = join(__dirname, '../..');

const FILES = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((p) => p.replace(/\\/g, '/'))
  .filter((p) => p.endsWith('.tsx') && !/__tests__|\.test\./.test(p) && !p.endsWith('/search-input.tsx'))
  .map((path) => ({ path, text: readFileSync(join(SRC, path), 'utf8') }));

/** 取出每個 <input …> 標籤全文（屬性裡有 {} 與 =>，要自己數括號） */
function inputTags(src: string): string[] {
  return [...src.matchAll(/<input\b/g)].map((m) => {
    let depth = 0;
    let i = m.index! + m[0].length;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      else if (src[i] === '>' && depth === 0) break;
    }
    return src.slice(m.index!, i + 1);
  });
}
// 沒有 onChange 的是送出表單才查，不在此限
const isSearch = (tag: string) =>
  /onChange=/.test(tag) && (/type="search"/.test(tag) || /(placeholder|aria-label)=("[^"]*|\{[^>]*?)(搜尋|篩選|查詢)/.test(tag));
const offenders = FILES.filter(({ text }) => inputTags(text).some(isSearch)).map(({ path }) => path);

describe('搜尋欄位守門', () => {
  it('掃得到東西（規則本身沒失效）', () => {
    expect(FILES.filter(({ text }) => text.includes('<SearchInput')).length).toBeGreaterThanOrEqual(4);
    expect(isSearch('<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋單號" />')).toBe(true);
  });

  it('搜尋／篩選欄位不直接寫 <input>，改用 SearchInput', () => {
    expect(offenders).toEqual([]);
  });
});
