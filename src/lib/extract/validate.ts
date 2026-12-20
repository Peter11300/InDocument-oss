/**
 * 規則式 confidence 驗證 — 不信 LLM 自評，靠規則算每個欄位的可信度。
 *
 * 驗證項目：
 * - sum-check：Σ(qty × price) ± 1% vs total
 * - date sanity：拒未來日 / 拒 > 2 年前
 * - item count：< 50（防 OCR 把雜訊吐成超多假品項）
 * - supplier fuzzy match：對 user 的 Supplier 表做 Levenshtein/normalize 比對
 *
 * 結果存到 PurchaseOrder.ocrConfidence，供 review UI 上 ring 視覺化用。
 */

import type { GeminiResult } from './parse-result';

export type FieldConfidence = {
  supplierName: number; // 0-1
  supplierTaxId: number;
  orderDate: number;
  total: number;
  items: number;
  overall: number;
};

export type ValidationWarning = {
  code: string;
  field: string;
  message: string;
};

export type ValidationResult = {
  confidence: FieldConfidence;
  warnings: ValidationWarning[];
  /** OCR 抓到的 supplierName fuzzy match 到的 supplier id（找不到則 null） */
  matchedSupplierId: string | null;
  /** sum-check 是否通過（總額是否符合明細） */
  sumCheckOk: boolean;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TAX_ID_RE = /^\d{8}$/;
const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;

export type ValidateInput = {
  result: GeminiResult;
  /** user 既有 supplier 列表（id + name），用於 fuzzy match */
  knownSuppliers: Array<{ id: string; name: string }>;
  /** 當前時間（給測試注入） */
  now?: Date;
};

export function validate({ result, knownSuppliers, now = new Date() }: ValidateInput): ValidationResult {
  const warnings: ValidationWarning[] = [];

  // === supplierName ===
  const matched = result.supplierName
    ? fuzzyMatchSupplier(result.supplierName, knownSuppliers)
    : null;
  const supplierConf = matched
    ? 1.0
    : result.supplierName
      ? 0.4 // 有抓到名字但找不到對應 supplier → 低信心
      : 0;
  if (result.supplierName && !matched) {
    warnings.push({
      code: 'SUPPLIER_NEEDS_REVIEW',
      field: 'supplierName',
      message: `「${result.supplierName}」找不到對應供應商，請確認或快速建立`,
    });
  }

  // === supplierTaxId ===
  const taxIdConf =
    result.supplierTaxId && TAX_ID_RE.test(result.supplierTaxId) ? 1.0 : 0;
  if (result.supplierTaxId && !TAX_ID_RE.test(result.supplierTaxId)) {
    warnings.push({
      code: 'TAX_ID_INVALID',
      field: 'supplierTaxId',
      message: '統編格式不正確（應為 8 位數字）',
    });
  }

  // === orderDate ===
  let dateConf = 0;
  if (result.orderDate && DATE_RE.test(result.orderDate)) {
    const d = new Date(result.orderDate);
    if (!Number.isNaN(d.getTime())) {
      const diffFromNow = d.getTime() - now.getTime();
      if (diffFromNow > 24 * 60 * 60 * 1000) {
        warnings.push({
          code: 'DATE_FUTURE',
          field: 'orderDate',
          message: '進貨日期是未來，請確認',
        });
        dateConf = 0.2;
      } else if (-diffFromNow > TWO_YEARS_MS) {
        warnings.push({
          code: 'DATE_TOO_OLD',
          field: 'orderDate',
          message: '進貨日期超過 2 年前，請確認',
        });
        dateConf = 0.2;
      } else {
        dateConf = 1.0;
      }
    }
  }

  // === items count ===
  const items = result.items ?? [];
  if (items.length > 50) {
    warnings.push({
      code: 'TOO_MANY_ITEMS',
      field: 'items',
      message: `品項數 ${items.length} 異常多，可能 OCR 抓到雜訊，請檢查`,
    });
  }
  const itemsConf =
    items.length === 0 ? 0 : items.length > 50 ? 0.3 : 0.9;

  // === sum-check：Σ(qty × price) vs total ===
  const computedTotal = items.reduce(
    (sum, it) => sum + (it.quantity ?? 0) * (it.unitPrice ?? 0),
    0,
  );
  let sumCheckOk = false;
  let totalConf = 0;
  if (result.total != null && computedTotal > 0) {
    // 分母取絕對值：總額被讀成負數時，差距會變負數而「通過」對拍
    const diffPct = Math.abs(result.total - computedTotal) / Math.abs(result.total);
    if (diffPct < 0.01) {
      sumCheckOk = true;
      totalConf = 1.0;
    } else if (diffPct < 0.05) {
      sumCheckOk = false;
      totalConf = 0.5;
      warnings.push({
        code: 'SUM_MISMATCH',
        field: 'total',
        message: `總額 ${result.total} vs 明細小計 ${computedTotal.toFixed(2)} 差距 ${(diffPct * 100).toFixed(1)}%`,
      });
    } else {
      totalConf = 0.2;
      warnings.push({
        code: 'SUM_MISMATCH',
        field: 'total',
        message: `總額與明細差距過大（${(diffPct * 100).toFixed(1)}%），請逐項核對`,
      });
    }
  } else if (result.total != null) {
    totalConf = 0.6; // 有總額但明細缺
  }

  // === overall ===
  const overall = average([
    supplierConf,
    taxIdConf,
    dateConf,
    totalConf,
    itemsConf,
  ]);

  return {
    confidence: {
      supplierName: supplierConf,
      supplierTaxId: taxIdConf,
      orderDate: dateConf,
      total: totalConf,
      items: itemsConf,
      overall,
    },
    warnings,
    matchedSupplierId: matched?.id ?? null,
    sumCheckOk,
  };
}

function average(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

// ============================================================
// Supplier fuzzy match（normalize + Levenshtein）
// ============================================================

function normalize(s: string): string {
  return s
    .replace(/[\s（）()「」『』,，.。\-　]/g, '')
    .toLowerCase();
}

/** 找出最像的 supplier，相似度 ≥ 0.7 才回；否則 null。 */
export function fuzzyMatchSupplier(
  query: string,
  suppliers: Array<{ id: string; name: string }>,
): { id: string; name: string; similarity: number } | null {
  const nq = normalize(query);
  if (!nq) return null;

  let best: { id: string; name: string; similarity: number } | null = null;
  for (const s of suppliers) {
    const ns = normalize(s.name);
    const sim = stringSimilarity(nq, ns);
    if (!best || sim > best.similarity) {
      best = { id: s.id, name: s.name, similarity: sim };
    }
  }
  if (best && best.similarity >= 0.7) return best;
  return null;
}

/** 0-1 similarity，基於 Levenshtein distance。 */
function stringSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  const maxLen = Math.max(a.length, b.length);
  return 1 - dist / maxLen;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  let curr: number[] = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}
