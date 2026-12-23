/**
 * Taiwan e-invoice structured extraction via Gemini Vision.
 *
 * Uses anti-hallucination prompting + strict JSON Schema + Zod runtime validation
 * + server-side business rule cross-checks.
 */

import { GoogleGenerativeAI, SchemaType, type Schema } from '@google/generative-ai';
import { z } from 'zod';
import { isRetryable, stripJsonWrapper, withTimeout } from './gemini-utils.js';
import {
  checkItemsSum,
  checkTotalSum,
  computeFinalConfidence,
  isReasonableInvoiceDate,
  isValidInvoiceNumber,
  isValidRandomCode,
  isValidTaiwanTaxId,
} from './validators.js';

export const SYSTEM_PROMPT = `你是台灣進貨憑證與電子發票辨識 agent。任務是從上傳的影像中抽取結構化欄位。

【絕對紀律】
1. ❌ 不准幻想 QR Code 內容：QR 是 raw bit pattern，你「無法 pixel-decode」。即使紙面有印發票號碼/日期/隨機碼，那是紙面 OCR 的結果，**不是** QR payload。任何時候都不要在輸出裡塞 QR payload 字串。
2. ❌ 不准猜測看不到的數字：金額、稅額只能從紙面實際印出的數字讀。看不到的欄位一律 null。
3. ❌ 不准把賣方名稱當買方統編、不准把日期算成今天，所有欄位嚴格從紙面讀。
4. ✅ 文件類型分類要誠實：分不清就回 "OTHER" 或 "UNREADABLE"。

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

export interface ExtractEinvoiceInput {
  imageBuffer: Buffer;
  /** Defaults to process.env.GEMINI_API_KEY */
  apiKey?: string;
  /** Defaults to "gemini-3.5-flash-lite" */
  model?: string;
  /** Defaults to "image/jpeg" */
  mimeType?: string;
  /** Request timeout in ms (default 30000) */
  timeoutMs?: number;
}

export interface ExtractEinvoiceOutput {
  result: EinvoiceVisionResult | null;
  rawResponse: string | null;
  error?: string;
  tokensIn?: number;
  tokensOut?: number;
}

export async function extractEinvoiceFromImage({
  imageBuffer,
  apiKey = process.env.GEMINI_API_KEY,
  model: modelName = 'gemini-3.5-flash-lite',
  mimeType = 'image/jpeg',
  timeoutMs = 30000,
}: ExtractEinvoiceInput): Promise<ExtractEinvoiceOutput> {
  if (!imageBuffer || imageBuffer.length === 0) {
    return { result: null, rawResponse: null, error: 'EMPTY_IMAGE' };
  }
  if (!apiKey) {
    throw new Error('Gemini API key is required (pass apiKey or set GEMINI_API_KEY)');
  }

  const client = new GoogleGenerativeAI(apiKey);
  const model = client.getGenerativeModel({
    model: modelName,
    systemInstruction: SYSTEM_PROMPT,
    // No thinkingConfig / temperature: callers may pick any model, and generations disagree on them
    // (2.x: thinkingBudget, 3.x: thinkingLevel, 3.8 Flash rejects "minimal"). The default model already
    // thinks at "minimal"; for others, thinking tokens count toward maxOutputTokens.
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      maxOutputTokens: 8192,
    },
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
  const MAX_ATTEMPTS = 4;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await withTimeout(
        model.generateContent(userPart),
        timeoutMs,
        'Gemini Vision extract',
      );
      const responseText = res.response.text();
      const usage = res.response.usageMetadata;

      const cleaned = stripJsonWrapper(responseText);

      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (parseErr) {
        return {
          result: null,
          rawResponse: responseText,
          error: `JSON_PARSE_FAIL: ${(parseErr as Error).message.slice(0, 100)}`,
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

export interface ValidatedEinvoiceOutput extends ExtractEinvoiceOutput {
  validation: {
    taxIdValid: boolean;
    invoiceNumberValid: boolean;
    randomCodeValid: boolean;
    invoiceDateOk: boolean;
    sumOk: boolean;
    itemsSumOk: boolean;
    finalConfidence: 'high' | 'medium' | 'low';
    warnings: string[];
  } | null;
}

/**
 * High-level helper: extract fields with Gemini Vision and cross-validate against Taiwan e-invoice rules.
 */
export async function extractAndValidateEinvoice(
  input: ExtractEinvoiceInput,
): Promise<ValidatedEinvoiceOutput> {
  const out = await extractEinvoiceFromImage(input);
  if (!out.result) {
    return { ...out, validation: null };
  }

  const r = out.result;
  const taxIdValid = r.sellerTaxId ? isValidTaiwanTaxId(r.sellerTaxId) : true;
  const invoiceNumberValid = r.invoiceNumber ? isValidInvoiceNumber(r.invoiceNumber) : true;
  const randomCodeValid = r.randomCode ? isValidRandomCode(r.randomCode) : true;
  const dateRes = r.invoiceDate ? isReasonableInvoiceDate(new Date(r.invoiceDate)) : { ok: true };
  const sumRes = checkTotalSum(r.subtotal ?? null, r.taxAmount ?? null, r.totalAmount ?? null);
  const itemsRes = checkItemsSum(r.items, r.subtotal ?? null);

  const final = computeFinalConfidence({
    geminiConfidence: r.confidence,
    taxIdValid,
    invoiceNumberValid,
    invoiceDateOk: dateRes.ok,
    sumOk: sumRes.ok,
    itemsSumOk: itemsRes.ok,
  });

  return {
    ...out,
    validation: {
      taxIdValid,
      invoiceNumberValid,
      randomCodeValid,
      invoiceDateOk: dateRes.ok,
      sumOk: sumRes.ok,
      itemsSumOk: itemsRes.ok,
      finalConfidence: final.level,
      warnings: final.reasons,
    },
  };
}
