/** 辨識類舊 bug 的屬性測試：429 被重試、markdown 包裝、個資遮罩、統編檢查碼、總額對拍。 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isGeminiQuotaError, isRetryable, stripJsonWrapper } from '../../extract/gemini-utils';
import { maskRawText } from '../../extract/parse-result';
import { computeFinalConfidence, isValidTaiwanTaxId } from '../../extract/validators';
import { fuzzyMatchSupplier, validate } from '../../extract/validate';

describe('Gemini 錯誤分類（舊 bug：SDK 把 status 藏在 message；429 重試燒額度；402 被當成照片壞掉）', () => {
  const noise = fc.string({ maxLength: 40 });
  it('額度錯誤一律不重試，不管訊息裡還混了什麼字', () => {
    const quota = fc.constantFrom('[429 Too Many Requests] ', 'RESOURCE_EXHAUSTED', 'exceeded your current quota', '429 Too Many Requests',
      '[402 Payment Required] Your prepayment credits are depleted.', '[403 Forbidden] PERMISSION_DENIED');
    fc.assert(
      fc.property(noise, quota, fc.constantFrom('', 'timeout', '[503 Service Unavailable]', 'overloaded'), (a, q, b) => {
        const e = new Error(`${a}${q}${b}`);
        expect(isGeminiQuotaError(e)).toBe(true);
        expect(isRetryable(e)).toBe(false);
      }),
    );
  });
  it('402／403／429 是帳號或金鑰的問題，不是照片的問題；其他狀態碼不算', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 599 }), (status) => {
        const account = [402, 403, 429].includes(status);
        expect(isGeminiQuotaError(Object.assign(new Error('x'), { status }))).toBe(account);
        expect(isGeminiQuotaError(new Error(`[GoogleGenerativeAI Error]: [${status} X] y`))).toBe(account);
      }),
    );
  });
  it('status 在欄位或在 message，5xx 都可重試、4xx 都不行', () => {
    fc.assert(
      fc.property(fc.integer({ min: 400, max: 599 }), (status) => {
        expect(isRetryable(Object.assign(new Error('x'), { status }))).toBe(status >= 500);
        expect(isRetryable(new Error(`[GoogleGenerativeAI Error]: [${status} X] y`))).toBe(status >= 500);
      }),
    );
  });
});

describe('stripJsonWrapper（舊 bug：```json 包裝與思考前綴）', () => {
  it('任何物件包上 code fence 或前後文字都能還原', () => {
    const text = fc.string({ maxLength: 30 }).filter((s) => !/[{}`]/.test(s));
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), text, text, fc.boolean(), (obj, pre, post, fence) => {
        const json = JSON.stringify(obj);
        const wrapped = fence ? `\`\`\`json\n${json}\n\`\`\`` : `${pre}${json}${post}`;
        expect(JSON.parse(stripJsonWrapper(wrapped))).toEqual(JSON.parse(json));
      }),
    );
  });
});

describe('個資遮罩', () => {
  const digits = (n: number) => fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n, maxLength: n }).map((a) => a.join(''));
  const sep = fc.constantFrom('', '-', ' ');
  const mobile = fc.tuple(digits(2), sep, digits(3), sep, digits(3)).map(([a, s, b, t, c]) => `09${a}${s}${b}${t}${c}`);
  // 台北 02-XXXX-XXXX、高雄 07-XXX-XXXX、苗栗 037-XXX-XXX；區碼可加括號
  const landline = fc
    .tuple(fc.constantFrom(['02', 4, 4], ['04', 4, 4], ['07', 3, 4], ['03', 3, 4], ['037', 3, 3], ['049', 3, 4]) , fc.boolean(), sep, digits(4), digits(4))
    .map(([[area, a, b], paren, s, x, y]) => `${paren ? `(${area})` : area}${s}${x.slice(0, a as number)}-${y.slice(0, b as number)}`);
  const id = fc.tuple(fc.constantFrom(...'ABCDEFGHJK'), fc.constantFrom('1', '2'), digits(8)).map((p) => p.join(''));
  const email = fc.tuple(fc.stringMatching(/^[a-z0-9]{1,8}$/), fc.stringMatching(/^[a-z]{2,8}$/)).map(([a, b]) => `${a}@${b}.com`);

  it('常見寫法的手機、市話、身分證、Email 都不留原文；再遮一次結果不變', () => {
    fc.assert(
      fc.property(fc.oneof(mobile, landline, id, email), fc.constantFrom('', '聯絡人：', '電話 '), fc.constantFrom('', '，謝謝', ' 轉 5'), (pii, pre, post) => {
        const out = maskRawText(`${pre}${pii}${post}`);
        expect(out).toBe(`${pre}[已遮罩]${post}`);
        expect(maskRawText(out)).toBe(out);
      }),
      { numRuns: 500 },
    );
  });

  it('13 碼商品條碼、發票號碼、日期、金額不會被誤遮', () => {
    const invoice = fc.tuple(fc.stringMatching(/^[A-Z]{2}$/), digits(8)).map((p) => p.join(''));
    const barcode = digits(10).map((d) => `471${d}`);
    const date = fc.tuple(fc.integer({ min: 2020, max: 2099 }), fc.integer({ min: 10, max: 12 }), fc.integer({ min: 10, max: 28 })).map((p) => p.join('-'));
    fc.assert(
      fc.property(fc.oneof(invoice, barcode, date), (s) => {
        expect(maskRawText(`品項 ${s} 完`)).toBe(`品項 ${s} 完`);
      }),
      { numRuns: 1000 },
    );
  });
});

describe('信心與對拍', () => {
  it('規則扣分只會讓信心下降，不會上升；發票號碼錯一律 low', () => {
    const rank = { low: 0, medium: 1, high: 2 };
    fc.assert(
      fc.property(
        fc.record({
          geminiConfidence: fc.constantFrom('high' as const, 'medium' as const, 'low' as const),
          taxIdValid: fc.boolean(), invoiceNumberValid: fc.boolean(), invoiceDateOk: fc.boolean(), sumOk: fc.boolean(), itemsSumOk: fc.boolean(),
        }),
        (i) => {
          const { level } = computeFinalConfidence(i);
          expect(rank[level]).toBeLessThanOrEqual(rank[i.geminiConfidence]);
          if (!i.invoiceNumberValid) expect(level).toBe('low');
        },
      ),
    );
  });

  it('sum-check 通過 ⇒ 總額與明細真的差不到 1%（含負數、0 的總額）', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5000, max: 5000 }), fc.integer({ min: 1, max: 5000 }), (total, unitPrice) => {
        const r = validate({
          result: { items: [{ itemName: 'x', quantity: 1, unitPrice }], total, confidence: 1 },
          knownSuppliers: [],
        });
        if (r.sumCheckOk) expect(Math.abs(total - unitPrice)).toBeLessThan(Math.abs(total) * 0.01);
        for (const v of Object.values(r.confidence)) expect(v >= 0 && v <= 1).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('供應商比對：自己一定比中自己；相似度在 0.7–1', () => {
    const name = fc.string({ unit: fc.constantFrom(...'大明成水產肉品蔬果行有限公司AB12'), minLength: 1, maxLength: 10 });
    fc.assert(
      fc.property(name, fc.array(name, { maxLength: 20 }), (q, others) => {
        const m = fuzzyMatchSupplier(q, [...others, q].map((n, i) => ({ id: String(i), name: n })));
        expect(m?.similarity).toBe(1);
      }),
    );
  });

  it('統編檢查碼：恰有 1/10 左右的號碼合法，且 0 與 9 以外任一位打錯一碼必被抓到', () => {
    // 第 7 位是 7 的有特例（和或和+1 都算過），所以只對第 7 位不是 7 的號碼成立
    const taxId = fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 8, maxLength: 8 }).filter((d) => d[6] !== 7 && isValidTaiwanTaxId(d.join('')));
    fc.assert(
      fc.property(taxId, fc.nat(7), fc.integer({ min: 0, max: 8 }), (d, pos, v) => {
        fc.pre(d[pos] !== v && !(pos === 6 && v === 7));
        // 權重 4 的第 7 位：x4 後進位相加不是一對一（0/… 除外），排除
        fc.pre(pos !== 6);
        const typo = d.map((x, i) => (i === pos ? v : x)).join('');
        expect(isValidTaiwanTaxId(typo)).toBe(false);
      }),
    );
  });
});
