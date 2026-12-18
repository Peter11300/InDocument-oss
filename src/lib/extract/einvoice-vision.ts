/**
 * Gemini Vision 電子發票辨識 — 直接餵原圖 + structured prompt 抽取所有欄位。
 *
 * 為什麼不用 QR decode：見 `scripts/poc/qr-decode-*.ts` POC，3 個純 JS QR lib
 *   (jsqr / @zxing/library / @nuintun/qrcode) 對拍照變形的小紙條都讀不到。
 *   Gemini Vision 直接 OCR 紙面文字反而把所有重要欄位準確抽出（B2C 證明聯
 *   紙面已印齊：發票號碼/統編/金額/日期/隨機碼）。
 *
 * 抗幻想紀律（critical）：
 *   - prompt 明確告訴 Gemini「你不能 pixel-decode QR」，否則它會用紙面文字
 *     編造假 QR payload（POC v1 親身踩到）
 *   - schema 內含 `fieldsActuallyVisible` 稽核陣列，server 可比對是否吻合
 *   - 五分類 documentType 讓 Gemini 自己回 UNREADABLE / OTHER 走 fallback
 *   - thinkingBudget=0 避免 2.5-flash 用 thinking tokens 吃光 maxOutputTokens
 *
 * Spec ref: 計畫 docs/PLANS/EINVOICE_VISION.md（待寫）
 */

import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import { env } from '../env';
import { isGeminiQuotaError, isRetryable, stripJsonWrapper, withTimeout } from './gemini-utils';
import {
  reserveGeminiBudget,
  recordGeminiTokens,
  tripGeminiUpstreamCooldown,
  GeminiBudgetExceededError,
} from '../gemini-budget';

let _client: GoogleGenerativeAI | null = null;
function getClient(): GoogleGenerativeAI {
  if (!_client) {
    if (!env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY 未設定（DRIVE_SYNC_ENABLED=true 時必填）');
    }
    _client = new GoogleGenerativeAI(env.GEMINI_API_KEY);
  }
  return _client;
}

// ── Prompt 與 Schema ────────────────────────────────────────────

export const SYSTEM_PROMPT = `你是台灣進貨憑證與電子發票辨識 agent。任務是從上傳的影像中抽取結構化欄位給進貨付款管理系統落地。

【絕對紀律】
1. ❌ 不准幻想 QR Code 內容：QR 是 raw bit pattern，你「無法 pixel-decode」。即使紙面有印發票號碼/日期/隨機碼，那是紙面 OCR 的結果，**不是** QR payload。任何時候都不要在輸出裡塞 QR payload 字串。
2. ❌ 不准猜測看不到的數字：金額、稅額只能從紙面實際印出的數字讀。看不到的欄位一律 null。
3. ❌ 不准把賣方名稱當買方統編、不准把日期算成今天，所有欄位嚴格從紙面讀。
4. ✅ 文件類型分類要誠實：分不清就回 "UNCERTAIN"。

【欄位語意】
- invoiceNumber：發票號碼（移除 dash，例 AB-12345678 → AB12345678）
- sellerTaxId：賣方統一編號，台灣 8 碼數字
- buyerTaxId：買方統編，B2B 三聯式才有；B2C 二聯式為 null
- totalAmount：含稅總額（紙面「總計」/ "TOTAL"）
- subtotal：未稅小計
- taxAmount：稅額
- items：商品明細列表；B2C 證明聯通常無明細，回空陣列；B2B 三聯式會列商品名/數量/單價
- documentType：EINVOICE_B2C（二聯式證明聯，無買方統編） / EINVOICE_B2B（三聯式有買方統編） / PAPER_RECEIPT（普通收據沒有發票號碼/QR 的） / OTHER（菜單、傳票等） / UNREADABLE（拍糊 / 反光 / 截到一半）
- confidence：high（所有關鍵欄位清晰）/ medium（部分欄位需要猜測）/ low（很多欄位不清楚）
- fieldsActuallyVisible：列出你「真的肉眼看得到」的欄位 key（用來給 server 端 audit，避免 hallucination）`;

const RESPONSE_SCHEMA: Schema = {
  type: SchemaType.OBJECT,
  properties: {
    documentType: {
      type: SchemaType.STRING,
      format: 'enum',
      enum: ['EINVOICE_B2C', 'EINVOICE_B2B', 'PAPER_RECEIPT', 'OTHER', 'UNREADABLE'],
    },
    confidence: {
      type: SchemaType.STRING,
      format: 'enum',
      enum: ['high', 'medium', 'low'],
    },
    invoiceNumber: { type: SchemaType.STRING, nullable: true },
    invoiceDate: {
      type: SchemaType.STRING,
      nullable: true,
      description: 'YYYY-MM-DD 西元年（民國年自動轉換）',
    },
    invoicePeriod: { type: SchemaType.STRING, nullable: true, description: '例 115年03-04月' },
    randomCode: { type: SchemaType.STRING, nullable: true },
    sellerTaxId: { type: SchemaType.STRING, nullable: true },
    sellerName: { type: SchemaType.STRING, nullable: true },
    buyerTaxId: { type: SchemaType.STRING, nullable: true },
    totalAmount: { type: SchemaType.NUMBER, nullable: true },
    subtotal: { type: SchemaType.NUMBER, nullable: true },
    taxAmount: { type: SchemaType.NUMBER, nullable: true },
    taxRate: { type: SchemaType.NUMBER, nullable: true },
    items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          quantity: { type: SchemaType.NUMBER },
          unitPrice: { type: SchemaType.NUMBER },
          amount: { type: SchemaType.NUMBER },
        },
        required: ['name', 'quantity', 'unitPrice', 'amount'],
      },
    },
    notes: { type: SchemaType.STRING, nullable: true },
    fieldsActuallyVisible: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    rejectReason: {
      type: SchemaType.STRING,
      nullable: true,
      description: 'documentType=UNREADABLE/OTHER 時填具體原因，否則 null',
    },
  },
  required: ['documentType', 'confidence', 'items', 'fieldsActuallyVisible'],
};

// ── Result schema (Zod for runtime validation) ─────────────────

export const EinvoiceVisionResultSchema = z.object({
  documentType: z.enum(['EINVOICE_B2C', 'EINVOICE_B2B', 'PAPER_RECEIPT', 'OTHER', 'UNREADABLE']),
  confidence: z.enum(['high', 'medium', 'low']),
  invoiceNumber: z.string().nullable().optional(),
  invoiceDate: z.string().nullable().optional(),
  invoicePeriod: z.string().nullable().optional(),
  randomCode: z.string().nullable().optional(),
  sellerTaxId: z.string().nullable().optional(),
  sellerName: z.string().nullable().optional(),
  buyerTaxId: z.string().nullable().optional(),
  totalAmount: z.number().nullable().optional(),
  subtotal: z.number().nullable().optional(),
  taxAmount: z.number().nullable().optional(),
  taxRate: z.number().nullable().optional(),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number(),
      unitPrice: z.number(),
      amount: z.number(),
    }),
  ),
  notes: z.string().nullable().optional(),
  fieldsActuallyVisible: z.array(z.string()),
  rejectReason: z.string().nullable().optional(),
});

export type EinvoiceVisionResult = z.infer<typeof EinvoiceVisionResultSchema>;

// ── Public API ──────────────────────────────────────────────────

export interface ExtractEinvoiceInput {
  imageBuffer: Buffer;
  /** image/jpeg | image/png；preprocess pipeline 預設輸出 jpeg */
  mimeType?: string;
  /** 自訂 timeout (ms)，default 30000 */
  timeoutMs?: number;
  /** 呼叫者 userId（用於原子預算預扣與審計） */
  userId?: string;
}

export interface ExtractEinvoiceOutput {
  result: EinvoiceVisionResult | null;
  rawResponse: string | null;
  error?: string;
  tokensIn?: number;
  tokensOut?: number;
}

/**
 * 把預處理過的影像送 Gemini Vision，回結構化電子發票資料。
 *
 * 失敗回 { result: null, error }，由上游決定要不要 fallback 到原本 text-only pipeline。
 */
export async function extractEinvoiceFromImage({
  imageBuffer,
  mimeType = 'image/jpeg',
  timeoutMs = 30000,
  userId,
}: ExtractEinvoiceInput): Promise<ExtractEinvoiceOutput> {
  if (!imageBuffer || imageBuffer.length === 0) {
    return { result: null, rawResponse: null, error: 'EMPTY_IMAGE' };
  }

  // 防破產守門：呼叫前原子預扣全站月／日 + 單戶日額度（失敗直接拋出，絕不觸發外部付費 API）
  await reserveGeminiBudget({ userId });

  const model = getClient().getGenerativeModel({
    model: env.EXTRACTOR_MODEL,
    systemInstruction: SYSTEM_PROMPT,
    // thinkingConfig 是 Gemini 2.5+ 才有的欄位，SDK 型別還沒涵蓋。
    // 用 any cast：邊界 SDK API 抗型別不全，業務型別仍由 EinvoiceVisionResultSchema 守住
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      temperature: 0.1,
      // thinkingBudget=0 下單張發票 JSON 約 300–800 tokens，限制 2048 防止異常長輸出浪費費用
      maxOutputTokens: 2048,
      thinkingConfig: { thinkingBudget: 0 },
    } as any,
  });

  const userPart = [
    { text: '請辨識這張影像並依 schema 輸出。' },
    {
      inlineData: {
        mimeType,
        data: imageBuffer.toString('base64'),
      },
    },
  ];

  let lastError: unknown;
  // 最多 1 次重試（原 4 次在異常時會放大 4 倍呼叫量）
  const MAX_ATTEMPTS = 2;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await withTimeout(
        model.generateContent(userPart),
        timeoutMs,
        'Gemini Vision extract',
      );
      const responseText = res.response.text();
      const usage = res.response.usageMetadata;
      await recordGeminiTokens({
        userId,
        tokensIn: usage?.promptTokenCount,
        tokensOut: usage?.candidatesTokenCount,
      });

      const cleaned = stripJsonWrapper(responseText);

      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (parseErr) {
        return {
          result: null,
          rawResponse: responseText,
          error: `JSON_PARSE_FAIL: ${(parseErr as Error).message.slice(0, 100)} | snippet="${cleaned.slice(0, 200)}"`,
          tokensIn: usage?.promptTokenCount,
          tokensOut: usage?.candidatesTokenCount,
        };
      }

      const validated = EinvoiceVisionResultSchema.safeParse(parsed);
      if (!validated.success) {
        return {
          result: null,
          rawResponse: responseText,
          error: `SCHEMA_FAIL: ${validated.error.message.slice(0, 200)}`,
          tokensIn: usage?.promptTokenCount,
          tokensOut: usage?.candidatesTokenCount,
        };
      }

      return {
        result: validated.data,
        rawResponse: responseText,
        tokensIn: usage?.promptTokenCount,
        tokensOut: usage?.candidatesTokenCount,
      };
    } catch (err) {
      if (err instanceof GeminiBudgetExceededError) throw err;
      if (isGeminiQuotaError(err)) {
        // Google 上游免費額度觸頂：絕不重試，立即啟動全站冷卻並中止批次
        tripGeminiUpstreamCooldown(60_000);
        throw new GeminiBudgetExceededError(
          'upstream_quota',
          'Google 免費 AI 辨識額度已達上限或冷卻中，為避免產生費用已暫停辨識，請稍後再試或改手動輸入',
        );
      }
      lastError = err;
      if (attempt < MAX_ATTEMPTS - 1 && isRetryable(err)) {
        await new Promise((r) => setTimeout(r, 2000 * Math.pow(2, attempt)));
        continue;
      }
      break;
    }
  }

  return {
    result: null,
    rawResponse: null,
    error: `GEMINI_VISION_FAILED: ${(lastError as Error)?.message ?? 'unknown'}`,
  };
}
