/**
 * Taiwan e-invoice validation rules (pure functions, zero external dependencies).
 */

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

/**
 * Validate Taiwan 8-digit Business Accounting Number (統一編號).
 * Weights: [1, 2, 1, 2, 1, 2, 4, 1].
 */
export function isValidTaiwanTaxId(taxId: string): boolean {
  if (!/^\d{8}$/.test(taxId)) return false;
  if (taxId === '00000000') return false;

  const weights = [1, 2, 1, 2, 1, 2, 4, 1];
  const digits = taxId.split('').map(Number);

  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const product = digits[i] * weights[i];
    sum += Math.floor(product / 10) + (product % 10);
  }

  if (digits[6] === 7) {
    return sum % 10 === 0 || (sum + 1) % 10 === 0;
  }
  return sum % 10 === 0;
}

/** Taiwan e-invoice number format: 2 uppercase letters + 8 digits (without dash). */
export function isValidInvoiceNumber(no: string): boolean {
  return /^[A-Z]{2}\d{8}$/.test(no);
}

/** Random 4-digit code on Taiwan e-invoice proof slip. */
export function isValidRandomCode(code: string): boolean {
  return /^\d{4}$/.test(code);
}

const taiwanDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Invoice date sanity check: not in the future and not older than 5 years.
 *
 * Compares calendar days in Taiwan, not instants: a bare date parses as 00:00 UTC (08:00 in Taiwan),
 * so comparing against `now` rejected invoices issued today whenever it was before 08:00 in Taiwan.
 */
export function isReasonableInvoiceDate(date: Date, now: Date = new Date()): ValidationResult {
  if (Number.isNaN(date.getTime())) return { ok: false, reason: 'INVALID_DATE' };

  const invoiceDay = date.toISOString().slice(0, 10);
  const today = taiwanDay.format(now);
  const fiveYearsAgo = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;

  if (invoiceDay > today) return { ok: false, reason: 'FUTURE_DATE' };
  if (invoiceDay < fiveYearsAgo) return { ok: false, reason: 'TOO_OLD' };
  return { ok: true };
}

/** Cross-check subtotal + taxAmount ≈ total (default tolerance ±$1). */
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

/** Cross-check sum(items.amount) ≈ subtotal (default tolerance ±$1). */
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

  if (!input.invoiceNumberValid) {
    reasons.push('INVOICE_NUMBER_FORMAT_FAIL');
    return { level: 'low', reasons };
  }

  if (!input.taxIdValid) reasons.push('TAX_ID_CHECKSUM_FAIL');
  if (!input.invoiceDateOk) reasons.push('DATE_OUT_OF_RANGE');
  if (!input.sumOk) reasons.push('SUM_MISMATCH');
  if (!input.itemsSumOk) reasons.push('ITEMS_SUM_MISMATCH');

  let level = input.geminiConfidence;
  if (reasons.length > 0) {
    if (level === 'high') level = 'medium';
    else if (level === 'medium') level = 'low';
  }
  return { level, reasons };
}
