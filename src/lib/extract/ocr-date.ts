import { isRealIsoDate } from '@/lib/schemas/common';

/**
 * 辨識到的日期 → 存在的 YYYY-MM-DD；認不出來回 null（呼叫端改用今天，並把信心降級）。
 * 提示詞要求回西元 ISO，但模型偶爾會回 115/03/04、2026年3月4日、20260304 或 2026-02-30，
 * 直接丟給 new Date() 不是 Invalid Date（整張單建不起來、辨識額度白扣）就是靜默差幾天。
 */
export function normalizeOcrDate(raw: string | null | undefined): string | null {
  const m =
    /^\s*(\d{2,4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/.exec(raw ?? '') ??
    /^\s*(\d{4})(\d{2})(\d{2})(?!\d)/.exec(raw ?? '');
  if (!m) return null;
  const year = Number(m[1]) < 1000 ? Number(m[1]) + 1911 : Number(m[1]);
  const iso = `${year}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isRealIsoDate(iso) ? iso : null;
}
