/**
 * 台灣時區（Asia/Taipei, UTC+8，無日光節約時間）日期與區間計算工具。
 *
 * 為什麼不用伺服器本地時間 `new Date(y, m, d)`：
 *   VPS / Docker 容器預設跑在 UTC，凌晨 00:00–07:59 台灣時間會被當成前一天或上個月，
 *   造成「今日 OCR 額度」、「本月進貨」、「7 天內到期」在深夜錯位。
 */

const TAIWAN_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface TaiwanDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

/** 取得某個時間點在台灣時區的年、月、日 */
export function getTaiwanDateParts(now: Date = new Date()): TaiwanDateParts {
  const shifted = new Date(now.getTime() + TAIWAN_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** 台灣當日 YYYY-MM-DD */
export function getTaiwanDateIso(now: Date = new Date()): string {
  const { year, month, day } = getTaiwanDateParts(now);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 台灣當日 00:00:00 對應的 UTC Date（適合查 timestamptz >= dayStart） */
export function getTaiwanDayStartUtc(now: Date = new Date()): Date {
  const { year, month, day } = getTaiwanDateParts(now);
  return new Date(Date.UTC(year, month - 1, day) - TAIWAN_OFFSET_MS);
}

/** 台灣某月 1 號的純日期字串 YYYY-MM-01（適合查 PostgreSQL DATE 欄位） */
export function getTaiwanMonthDateIso(now: Date = new Date(), offsetMonths = 0): string {
  const { year, month } = getTaiwanDateParts(now);
  const d = new Date(Date.UTC(year, month - 1 + offsetMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** 台灣當日加減 N 天的純日期字串 YYYY-MM-DD（適合查 PostgreSQL DATE 欄位） */
export function getTaiwanDateIsoShifted(now: Date = new Date(), offsetDays = 0): string {
  const { year, month, day } = getTaiwanDateParts(now);
  const d = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
