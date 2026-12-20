/**
 * Vision Pipeline — 把 Gemini Vision 結果 adapter 成 sync.ts 既有 GeminiResult 形狀。
 *
 * 設計目標：
 *   - 讓 sync.ts processOneFile 可以「先試 Vision、失敗 fall back 到 Drive OCR + 文字 Gemini」
 *   - Vision 結果適配為現有 GeminiResult 形狀，下游 transaction / supplier 邏輯免大改
 *   - 額外 e-invoice 欄位（invoiceNumber/invoiceDate/randomCode/confidenceLevel）
 *     獨立回傳給 transaction 層寫入新 PO 欄位
 *
 * 失敗情境（會 fallback 到 Drive OCR 路線）：
 *   - Vision call 本身錯（network / rate limit / schema fail）
 *   - documentType=UNREADABLE / OTHER（Vision 自評讀不出）
 *   - documentType=PAPER_RECEIPT 且 invoiceNumber=null（不像電子發票，走文字 OCR 比較穩）
 *
 * 成功情境：
 *   - documentType=EINVOICE_B2C / EINVOICE_B2B with valid invoiceNumber → 走 Vision
 *   - 即使 sellerTaxId 不過 checksum，仍走 Vision（B2C 常印 POS 內部碼）
 */

import { extractEinvoiceFromImage, type EinvoiceVisionResult } from '../extract/einvoice-vision';
import {
  isValidTaiwanTaxId,
  isValidInvoiceNumber,
  isValidRandomCode,
  isReasonableInvoiceDate,
  checkTotalSum,
  checkItemsSum,
  computeFinalConfidence,
} from '../extract/validators';
import { sanitizeGeminiResult, type GeminiResult } from '../extract/parse-result';
import { normalizeOcrDate } from '../extract/ocr-date';

/** 適配後可塞回 sync.ts 既有 GeminiResult 形狀 */
export interface VisionExtractSuccess {
  source: 'vision';
  /** 適配為 GeminiResult 形狀的資料，給既有 supplier resolver / totals 計算用 */
  geminiResult: GeminiResult;
  /** 額外的 e-invoice 欄位，給 transaction 層寫進 PurchaseOrder 新欄位 */
  einvoiceFields: {
    invoiceNumber: string | null;
    invoiceDate: Date | null;
    invoiceRandomCode: string | null;
    confidenceLevel: 'high' | 'medium' | 'low';
    confidenceReasons: string[];
    documentType: EinvoiceVisionResult['documentType'];
    sellerTaxIdValid: boolean;
  };
  rawResponse: string;
  tokensIn?: number;
  tokensOut?: number;
}

export interface VisionExtractFallback {
  source: 'fallback-needed';
  reason: string;
  /** 原始 Vision 回應供 debug；可能是 null（連 call 都沒成功） */
  rawResponse: string | null;
}

export type VisionExtractResult = VisionExtractSuccess | VisionExtractFallback;

/**
 * 對預處理過的 image buffer 跑 Vision pipeline。
 *
 * @param imageBuffer 已經 preprocessForVision 處理過的 JPEG buffer
 */
export async function tryVisionExtract(
  imageBuffer: Buffer,
  options?: { userId?: string },
): Promise<VisionExtractResult> {
  const out = await extractEinvoiceFromImage({
    imageBuffer,
    userId: options?.userId,
  });

  if (!out.result) {
    return {
      source: 'fallback-needed',
      reason: out.error ?? 'GEMINI_VISION_NULL_RESULT',
      rawResponse: out.rawResponse,
    };
  }

  const r = { ...out.result, invoiceDate: normalizeOcrDate(out.result.invoiceDate) };

  // 文件類型判斷：UNREADABLE / OTHER 直接 fallback
  if (r.documentType === 'UNREADABLE' || r.documentType === 'OTHER') {
    return {
      source: 'fallback-needed',
      reason: `DOC_TYPE_${r.documentType}${r.rejectReason ? `: ${r.rejectReason}` : ''}`,
      rawResponse: out.rawResponse,
    };
  }

  // PAPER_RECEIPT 沒有 invoiceNumber → 走 Drive OCR（Drive 對普通收據純文字辨識可能更穩）
  if (r.documentType === 'PAPER_RECEIPT' && !r.invoiceNumber) {
    return {
      source: 'fallback-needed',
      reason: 'PAPER_RECEIPT_NO_INVOICE_NUMBER',
      rawResponse: out.rawResponse,
    };
  }

  // EINVOICE_* 沒有 invoiceNumber 也是怪事 → fallback
  if (
    (r.documentType === 'EINVOICE_B2C' || r.documentType === 'EINVOICE_B2B') &&
    !r.invoiceNumber
  ) {
    return {
      source: 'fallback-needed',
      reason: 'EINVOICE_NO_INVOICE_NUMBER',
      rawResponse: out.rawResponse,
    };
  }

  // 跑 validators 算 final confidence
  const taxIdValid = r.sellerTaxId ? isValidTaiwanTaxId(r.sellerTaxId) : true;
  const invoiceNumberValid = r.invoiceNumber ? isValidInvoiceNumber(r.invoiceNumber) : true;
  const randomCodeValid = r.randomCode ? isValidRandomCode(r.randomCode) : true;
  // 沒有日期時進貨日會用今天代替，到期日可能差一個月：不可當成「高信任」讓使用者一鍵確認
  const dateOk = r.invoiceDate ? isReasonableInvoiceDate(new Date(r.invoiceDate)).ok : false;
  const sumOk = checkTotalSum(r.subtotal ?? null, r.taxAmount ?? null, r.totalAmount ?? null).ok;
  const itemsSumOk = checkItemsSum(r.items, r.subtotal ?? null).ok;

  const final = computeFinalConfidence({
    geminiConfidence: r.confidence,
    taxIdValid,
    invoiceNumberValid,
    invoiceDateOk: dateOk,
    sumOk,
    itemsSumOk,
  });

  // invoiceNumber 致命錯（格式不對）→ fallback（讓 Drive OCR 再試一次）
  if (!invoiceNumberValid && r.invoiceNumber) {
    return {
      source: 'fallback-needed',
      reason: `INVOICE_NUMBER_FORMAT_FAIL: got "${r.invoiceNumber}"`,
      rawResponse: out.rawResponse,
    };
  }

  // randomCode 格式不對只記 warning，不 fallback
  if (!randomCodeValid && r.randomCode) {
    final.reasons.push('RANDOM_CODE_FORMAT_FAIL');
  }

  return {
    source: 'vision',
    // 用 final.level（已合議 Gemini + 規則）填 GeminiResult.confidence，
    // 下游邏輯看到的是最終 confidence 不是 Gemini 自評
    geminiResult: sanitizeGeminiResult(adaptToGeminiResult(r, final.level)),
    einvoiceFields: {
      invoiceNumber: r.invoiceNumber ?? null,
      invoiceDate: r.invoiceDate ? new Date(r.invoiceDate) : null,
      invoiceRandomCode: r.randomCode ?? null,
      confidenceLevel: final.level,
      confidenceReasons: final.reasons,
      documentType: r.documentType,
      sellerTaxIdValid: taxIdValid,
    },
    rawResponse: out.rawResponse ?? '',
    tokensIn: out.tokensIn,
    tokensOut: out.tokensOut,
  };
}

/**
 * 把 Vision 結果適配為既有 GeminiResult 形狀，讓下游 supplier resolver / totals 計算
 * 不用大改。Vision 多出的欄位另外回傳。
 */
function adaptToGeminiResult(
  r: EinvoiceVisionResult,
  finalLevel: 'high' | 'medium' | 'low',
): GeminiResult {
  return {
    supplierName: r.sellerName ?? null,
    supplierTaxId: r.sellerTaxId ?? null,
    orderDate: r.invoiceDate ?? null,
    items: r.items.map((it) => ({
      itemName: it.name,
      unit: '',
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      amount: it.amount,
    })),
    subtotal: r.subtotal ?? null,
    taxAmount: r.taxAmount ?? null,
    total: r.totalAmount ?? null,
    notes: r.notes ?? null,
    confidence: confidenceLevelToScore(finalLevel),
  };
}

/** 'high'|'medium'|'low' → 0..1 score，給既有 GeminiResult.confidence 用 */
function confidenceLevelToScore(level: 'high' | 'medium' | 'low'): number {
  switch (level) {
    case 'high':
      return 0.9;
    case 'medium':
      return 0.6;
    case 'low':
      return 0.3;
  }
}
