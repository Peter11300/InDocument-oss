/**
 * Gemini structured output → 應用層 type，Zod 驗證 + PII regex 遮罩。
 *
 * 三層 PII 防護：
 * 1. prompt 指示不回傳（請見 prompts.ts）
 * 2. 此處 regex 遮罩兜底（LLM 失靈時最後一道）
 * 3. validate.ts 規則檢查（不信 LLM 自評）
 */

import { z } from 'zod';

export const GeminiItemSchema = z.object({
  itemName: z.string(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  unitPrice: z.number().nullable().optional(),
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

  return { result: maskPII(parsed.data) };
}

// ============================================================
// PII regex 遮罩（個資法 §8 配套，兜底 LLM）
// ============================================================

// 台灣手機 09xx-xxx-xxx / 09xxxxxxxxxx
const TW_MOBILE = /09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g;
// 市話 (0X)-XXXX-XXXX 或 0X-XXXXXXXX
const TW_LANDLINE = /0[2-8][-\s]?\d{4}[-\s]?\d{4}/g;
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
