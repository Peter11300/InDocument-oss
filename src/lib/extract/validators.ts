/**
 * 電子發票辨識結果驗證 — server-side 規則。
 *
 * 用途：Gemini Vision 抽出欄位後，server 用業務規則交叉驗證。
 *      validator 結果會合併到 confidenceLevel 與 ocrConfidence.warnings。
 *
 * 設計原則：
 *  - 所有 validator 為純函數（無副作用、無外部依賴），便於單元測試。
 *  - 不擲錯：不合法 → 回 { ok: false, reason }，由上游決定如何處理。
 *  - 數字比較容差 ±$1（避免四捨五入差異把整單打 invalid）。
 */

import { getTaiwanDateIso } from '../taiwan-time';

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

/**
 * 台灣統一編號 8 碼 checksum。
 * 演算法：8 碼數字，依序乘上 [1,2,1,2,1,2,4,1]，每位積各位數加總，
 * 如果第 7 位為 7，總和或總和+1 能被 10 整除即合法。
 *
 * Spec ref: https://www.fia.gov.tw/singlehtml/3?cntId=c4ba2b6b65a14d8e94f06bff70c6cd50
 */
export function isValidTaiwanTaxId(taxId: string): boolean {
  if (!/^\d{8}$/.test(taxId)) return false;
  // 政府從未配發全 0 統編，視為 placeholder / sentinel
  if (taxId === '00000000') return false;

  const weights = [1, 2, 1, 2, 1, 2, 4, 1];
  const digits = taxId.split('').map(Number);

  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const product = digits[i] * weights[i];
    // 進位累加：兩位數要拆成各位再加（例 8*2=16 → 1+6=7）
    sum += Math.floor(product / 10) + (product % 10);
  }

  // 第 7 位 (index 6) 若為 7，sum 或 sum+1 能被 10 整除都算過
  if (digits[6] === 7) {
    return sum % 10 === 0 || (sum + 1) % 10 === 0;
  }
  return sum % 10 === 0;
}

/**
 * 電子發票號碼格式：2 大寫英字 + 8 數字（去 dash 後）。
 */
export function isValidInvoiceNumber(no: string): boolean {
  return /^[A-Z]{2}\d{8}$/.test(no);
}

/**
 * 隨機碼：4 數字。
 */
export function isValidRandomCode(code: string): boolean {
  return /^\d{4}$/.test(code);
}

/**
 * 發票日期合理性：不可未來、不可早於 5 年前。
 * 比「台灣日期」不比時刻：純日期解析後是 UTC 00:00（= 台灣 08:00），
 * 直接跟現在比的話，台灣 08:00 前上傳當天的發票會被誤判成未來日期、信心降級。
 */
export function isReasonableInvoiceDate(date: Date, now: Date = new Date()): ValidationResult {
  if (Number.isNaN(date.getTime())) return { ok: false, reason: 'INVALID_DATE' };

  const invoiceDay = date.toISOString().slice(0, 10);
  const today = getTaiwanDateIso(now);
  const fiveYearsAgo = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;

  if (invoiceDay > today) return { ok: false, reason: 'FUTURE_DATE' };
  if (invoiceDay < fiveYearsAgo) return { ok: false, reason: 'TOO_OLD' };
  return { ok: true };
}

/**
 * 金額對拍：subtotal + taxAmount ≈ totalAmount（容差 ±$1）。
 * 任一欄位 null → 跳過驗證回 ok（資訊不足無法判斷）。
 */
export function checkTotalSum(
  subtotal: number | null,
  taxAmount: number | null,
  total: number | null,
  toleranceCents: number = 100,
): ValidationResult {
  if (subtotal === null || taxAmount === null || total === null) return { ok: true };

  const expected = subtotal + taxAmount;
  const diff = Math.abs(expected - total) * 100;
  if (diff > toleranceCents) {
    return {
      ok: false,
      reason: `SUM_MISMATCH: ${subtotal} + ${taxAmount} = ${expected}, but total = ${total}`,
    };
  }
  return { ok: true };
}

/**
 * 商品明細小計對拍：items.amount 加總 ≈ subtotal（容差 ±$1）。
 * items 為空陣列 → 跳過（B2C 證明聯沒明細是正常）。
 */
export function checkItemsSum(
  items: Array<{ amount: number }>,
  subtotal: number | null,
  toleranceCents: number = 100,
): ValidationResult {
  if (items.length === 0 || subtotal === null) return { ok: true };

  const sum = items.reduce((s, item) => s + item.amount, 0);
  const diff = Math.abs(sum - subtotal) * 100;
  if (diff > toleranceCents) {
    return {
      ok: false,
      reason: `ITEMS_SUM_MISMATCH: items sum ${sum} vs subtotal ${subtotal}`,
    };
  }
  return { ok: true };
}

/**
 * 總體 confidence 計算邏輯：
 *  - Gemini 回的 confidence + 規則驗證合議
 *  - 任何 critical validator fail → 強制降到 medium（即使 Gemini 說 high）
 *  - sellerTaxId checksum fail 或 invoiceNumber 格式錯 → 直接 low
 *
 * 設計：把 Gemini 的「視覺自信」與 server「規則自信」結合，避免 Gemini 看不到的問題（例如統編對但是亂碼）漏掉。
 */
export interface ConfidenceInputs {
  geminiConfidence: 'high' | 'medium' | 'low';
  taxIdValid: boolean;
  invoiceNumberValid: boolean;
  invoiceDateOk: boolean;
  sumOk: boolean;
  itemsSumOk: boolean;
}

export function computeFinalConfidence(input: ConfidenceInputs): {
  level: 'high' | 'medium' | 'low';
  reasons: string[];
} {
  const reasons: string[] = [];

  // 致命錯：發票號碼格式錯 → 整張無法當電子發票處理 → 直接 low。
  // （TAX_ID_CHECKSUM_FAIL 不算致命：B2C 證明聯實務上常印 POS 內部編號而非真統編，
  //   只要 invoiceNumber 合法就應該認得是電子發票）
  if (!input.invoiceNumberValid) {
    reasons.push('INVOICE_NUMBER_FORMAT_FAIL');
    return { level: 'low', reasons };
  }

  // 警示（每項降一級）：
  if (!input.taxIdValid) reasons.push('TAX_ID_CHECKSUM_FAIL');
  if (!input.invoiceDateOk) reasons.push('DATE_OUT_OF_RANGE');
  if (!input.sumOk) reasons.push('SUM_MISMATCH');
  if (!input.itemsSumOk) reasons.push('ITEMS_SUM_MISMATCH');

  // 起點 = Gemini 自評
  let level = input.geminiConfidence;
  if (reasons.length > 0) {
    if (level === 'high') level = 'medium';
    else if (level === 'medium') level = 'low';
  }
  return { level, reasons };
}
