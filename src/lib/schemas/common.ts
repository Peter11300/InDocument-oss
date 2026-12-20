import { z } from 'zod';

/** YYYY-MM-DD 而且曆法上真的有這一天（只驗格式的話，2026-02-30 會靜默變成 3/2，13 月會變成 500） */
export function isRealIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const isoDateString = z.string().refine(isRealIsoDate, '日期格式 YYYY-MM-DD，且必須是存在的日期');

/** 非負金額，最多 2 位小數；整數位上限對齊 DB 的 Decimal(14,2) */
export const decimalString = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, '金額必須為非負數，最多 2 位小數');

/** 去頭尾空白後不可為空 */
export const requiredName = (max: number) => z.string().trim().min(1).max(max);
