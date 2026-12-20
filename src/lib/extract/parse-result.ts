/**
 * Gemini structured output → 應用層 type，Zod 驗證 + PII regex 遮罩。
 *
 * 三層 PII 防護：
 * 1. prompt 指示不回傳（請見 prompts.ts）
 * 2. 此處 regex 遮罩兜底（LLM 失靈時最後一道）
 * 3. validate.ts 規則檢查（不信 LLM 自評）
 */

import { z } from 'zod';
import { normalizeOcrDate } from './ocr-date';

export const GeminiItemSchema = z.object({
  itemName: z.string(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  unitPrice: z.number().nullable().optional(),
  /** 票面上這一列的金額（只有 Vision 會給） */
  amount: z.number().nullable().optional(),
});

export const GeminiResultSchema = z.object({
  supplierName: z.string().nullable().optional(),
  supplierTaxId: z.string().nullable().optional(),
  orderDate: z.string().nullable().optional(),
  items: z.array(GeminiItemSchema),
  subtotal: z.number().nullable().optional(),
  taxAmount: z.number().nullable().optional(),
  total: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  confidence: z.number(),
});

export type GeminiResult = z.infer<typeof GeminiResultSchema>;

/**
 * 解析 Gemini 回的 JSON 字串。
 * 失敗回 null + errorCode（讓上游紀錄到 DriveFile.errorCode）。
 */
export function parseGeminiResult(rawJson: string): {
  result: GeminiResult | null;
  error?: string;
} {
  let json: unknown;
  try {
    json = JSON.parse(rawJson);
  } catch (err) {
    return { result: null, error: `INVALID_JSON: ${(err as Error).message}` };
  }

  const parsed = GeminiResultSchema.safeParse(json);
  if (!parsed.success) {
    return { result: null, error: `SCHEMA_FAIL: ${parsed.error.message.slice(0, 200)}` };
  }

  return { result: sanitizeGeminiResult(parsed.data) };
}

// ============================================================
// PII regex 遮罩（個資法 §8 配套，兜底 LLM）
// ============================================================

// 台灣手機 09xx-xxx-xxx / 09xxxxxxxxxx
// 前後不可再接數字：否則 13 碼商品條碼中間的 02xxxxxxxx 會被當成電話挖掉
const TW_MOBILE = /(?<!\d)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g;
// 市話：區碼 2 碼 + 7–8 碼，或區碼 3 碼 + 6–7 碼，區碼可加括號。例 02-2345-6789、(02)2345-6789、07-123-4567、(037)123-456
// 至少 9 碼，才不會誤遮發票號碼的 8 碼數字
const TW_LANDLINE =
  /(?<!\d)(?:(?:\(0[2-8]\)|0[2-8])[-\s]?\d{3,4}[-\s]?\d{4}|(?:\(0[3-8]\d\)|0[3-8]\d)[-\s]?\d{3}[-\s]?\d{3,4})(?!\d)/g;
// 台灣身分證 [A-Z][12]\d{8}
const TW_NATIONAL_ID = /[A-Z][12]\d{8}/g;
// E-mail（簡易）
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

const MASK = '[已遮罩]';

function maskString(s: string | null | undefined): string | null {
  if (!s) return s ?? null;
  return s
    .replace(TW_MOBILE, MASK)
    .replace(TW_LANDLINE, MASK)
    .replace(TW_NATIONAL_ID, MASK)
    .replace(EMAIL, MASK);
}

/**
 * 辨識結果進到應用層前的唯一清理點：個資遮罩 + 日期正規化。
 * 文字與 Vision 兩條辨識路徑都必須經過這裡（pii-wiring 測試會擋）。
 */
export function sanitizeGeminiResult(result: GeminiResult): GeminiResult {
  return { ...maskPII(result), orderDate: normalizeOcrDate(result.orderDate) };
}

/** 對 PII 風險欄位做 regex 遮罩。回新物件，原 result 不動。 */
export function maskPII(result: GeminiResult): GeminiResult {
  return {
    ...result,
    supplierName: maskString(result.supplierName ?? null),
    notes: maskString(result.notes ?? null),
    items: result.items.map((it) => ({
      ...it,
      itemName: maskString(it.itemName) ?? '',
    })),
  };
}

/** 給 ocrRawText 入庫前用的遮罩（保留結構但去除 PII） */
export function maskRawText(rawText: string): string {
  return rawText
    .replace(TW_MOBILE, MASK)
    .replace(TW_LANDLINE, MASK)
    .replace(TW_NATIONAL_ID, MASK)
    .replace(EMAIL, MASK);
}
