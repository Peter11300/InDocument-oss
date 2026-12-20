/**
 * 日期類舊 bug 的屬性測試：凌晨錯日、±時區推移、月底與閏日、不存在的日期。
 * 失敗時 fast-check 會印 seed 與 path，貼回 fc.assert 的第二個參數即可重現。
 */
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { computeAutoDueDate, fromIsoDate, isoDate } from '../../po/auto-due-date';
import { calculateAgingBucket, calculatePaymentStatus } from '../../payable';
import {
  getTaiwanDateIso,
  getTaiwanDateIsoShifted,
  getTaiwanDayStartUtc,
  getTaiwanMonthDateIso,
} from '../../taiwan-time';
import { isReasonableInvoiceDate } from '../../extract/validators';
import { createPurchaseOrderSchema } from '../../schemas/purchase-order';
import { createPaymentSchema } from '../../schemas/payment';

const DAY = 86_400_000;
const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const instant = fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2045-12-31T23:59:59Z'), noInvalidDate: true });
/** DB 的 @db.Date 讀回來的形狀：UTC 00:00 */
const dbDate = fc.integer({ min: 18_262, max: 27_000 }).map((d) => new Date(d * DAY));
const serverTz = fc.constantFrom('UTC', 'Asia/Taipei', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago');
const taipei = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });

describe('台灣日期（舊 bug：容器跑 UTC，凌晨 00:00–07:59 算成前一天）', () => {
  it('任何時刻都等於 Intl 的 Asia/Taipei 日期，且不受伺服器時區影響', () => {
    fc.assert(
      fc.property(instant, serverTz, (now, tz) => {
        process.env.TZ = tz;
        expect(getTaiwanDateIso(now)).toBe(taipei.format(now));
      }),
    );
  });

  it('台灣日界：dayStart ≤ now < dayStart + 24h，且 dayStart 落在同一個台灣日', () => {
    fc.assert(
      fc.property(instant, (now) => {
        const start = getTaiwanDayStartUtc(now);
        expect(start.getTime()).toBeLessThanOrEqual(now.getTime());
        expect(now.getTime() - start.getTime()).toBeLessThan(DAY);
        expect(getTaiwanDateIso(start)).toBe(getTaiwanDateIso(now));
      }),
    );
  });

  it('加減天數可逆；加減月份永遠是 1 號且月份差剛好 n', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -800, max: 800 }), fc.integer({ min: -48, max: 48 }), (now, n, m) => {
        const base = Date.parse(getTaiwanDateIso(now));
        expect((Date.parse(getTaiwanDateIsoShifted(now, n)) - base) / DAY).toBe(n);
        const idx = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
        const shifted = getTaiwanMonthDateIso(now, m);
        expect(shifted.endsWith('-01')).toBe(true);
        expect(idx(shifted) - idx(getTaiwanDateIso(now))).toBe(m);
      }),
    );
  });
});

describe('到期日（舊 bug：±時區把日期推前／推後一天）', () => {
  const term = fc.constantFrom('CASH', 'NET_DAYS', 'EOM_NET_DAYS');
  const days = fc.integer({ min: 0, max: 365 });

  it('不受伺服器時區影響，且 ISO 字串來回不變', () => {
    fc.assert(
      fc.property(dbDate, term, days, serverTz, (orderDate, paymentTermType, paymentTermDays, tz) => {
        process.env.TZ = 'UTC';
        const utc = isoDate(computeAutoDueDate({ orderDate, paymentTermType, paymentTermDays })!);
        process.env.TZ = tz;
        const due = isoDate(computeAutoDueDate({ orderDate, paymentTermType, paymentTermDays })!);
        expect(due).toBe(utc);
        expect(isoDate(fromIsoDate(due))).toBe(due);
      }),
    );
  });

  it('NET_DAYS 剛好差 N 天；月結 = 當月最後一天 + N；到期日不早於進貨日', () => {
    fc.assert(
      fc.property(dbDate, days, (orderDate, n) => {
        const at = (paymentTermType: string, paymentTermDays = n) =>
          Date.parse(isoDate(computeAutoDueDate({ orderDate, paymentTermType, paymentTermDays })!));
        const od = Date.parse(isoDate(orderDate));
        expect((at('NET_DAYS') - od) / DAY).toBe(n);
        const eom = new Date(at('EOM_NET_DAYS', 0));
        expect(eom.getUTCMonth()).toBe(orderDate.getUTCMonth());
        expect(new Date(eom.getTime() + DAY).getUTCDate()).toBe(1);
        expect((at('EOM_NET_DAYS') - eom.getTime()) / DAY).toBe(n);
        expect(at('EOM_NET_DAYS')).toBeGreaterThanOrEqual(od);
      }),
    );
  });

  it('單調：進貨日越晚，到期日不會越早', () => {
    fc.assert(
      fc.property(dbDate, fc.integer({ min: 0, max: 400 }), term, days, (a, gap, paymentTermType, paymentTermDays) => {
        const b = new Date(a.getTime() + gap * DAY);
        const due = (orderDate: Date) => computeAutoDueDate({ orderDate, paymentTermType, paymentTermDays })!.getTime();
        expect(due(b)).toBeGreaterThanOrEqual(due(a));
      }),
    );
  });
});

describe('帳齡與付款狀態', () => {
  it('帳齡只由「台灣今天 − 到期日」的天數決定，與伺服器時區、當下幾點無關', () => {
    const expected = (d: number) =>
      d <= 0 ? 'NOT_DUE' : d <= 30 ? 'OVERDUE_1_30' : d <= 60 ? 'OVERDUE_31_60' : d <= 90 ? 'OVERDUE_61_90' : d <= 180 ? 'OVERDUE_91_180' : 'OVERDUE_180_PLUS';
    fc.assert(
      fc.property(instant, fc.integer({ min: -60, max: 400 }), serverTz, (now, overdueDays, tz) => {
        process.env.TZ = tz;
        const today = Date.parse(getTaiwanDateIso(now));
        const due = new Date(today - overdueDays * DAY);
        expect(calculateAgingBucket(due, now)).toBe(expected(overdueDays));
      }),
    );
  });

  it('逾期 ⇔ 到期日 < 台灣今天；帳齡與付款狀態對「是否逾期」的判斷永遠一致', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -60, max: 400 }), fc.integer({ min: 1, max: 1e6 }), fc.nat(1e6), serverTz, (now, overdueDays, total, paidRaw, tz) => {
        process.env.TZ = tz;
        const paid = Math.min(paidRaw, total - 1);
        const due = new Date(Date.parse(getTaiwanDateIso(now)) - overdueDays * DAY);
        const status = calculatePaymentStatus({ voidedAt: null, paidAmount: paid, total, dueDate: due, today: now });
        expect(status.endsWith('OVERDUE')).toBe(overdueDays > 0);
        expect(status.startsWith('PARTIAL')).toBe(paid > 0);
        expect(status.endsWith('OVERDUE')).toBe(calculateAgingBucket(due, now) !== 'NOT_DUE');
      }),
    );
  });
});

describe('發票日期合理性', () => {
  it('台灣今天開立的發票，不管幾點上傳都不是「未來日期」；明天的一定是', () => {
    fc.assert(
      fc.property(instant, (now) => {
        expect(isReasonableInvoiceDate(new Date(getTaiwanDateIso(now)), now).ok).toBe(true);
        expect(isReasonableInvoiceDate(new Date(getTaiwanDateIsoShifted(now, 1)), now).reason).toBe('FUTURE_DATE');
      }),
    );
  });
});

describe('輸入邊界：不存在的日期', () => {
  const ymd = fc
    .tuple(fc.integer({ min: 2000, max: 2099 }), fc.integer({ min: 0, max: 19 }), fc.integer({ min: 0, max: 39 }))
    .map(([y, m, d]) => ({ y, m, d, s: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }));
  const exists = ({ y, m, d }: { y: number; m: number; d: number }) =>
    m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

  it('接受 ⇔ 曆法上真的有這一天（2/30 不可靜默變成 3/2，13 月不可變成 500）', () => {
    fc.assert(
      fc.property(ymd, (c) => {
        const po = createPurchaseOrderSchema.safeParse({
          supplierName: 'A',
          orderDate: c.s,
          items: [{ itemName: 'x', unit: '式', quantity: '1', unitPrice: '1' }],
        });
        const pay = createPaymentSchema.safeParse({
          purchaseOrderId: 'cjld2cjxh0000qzrmn831i7rn',
          amount: '1',
          paidAt: c.s,
          clientRequestId: '12345678',
        });
        expect(po.success).toBe(exists(c));
        expect(pay.success).toBe(exists(c));
      }),
      { numRuns: 500 },
    );
  });
});
