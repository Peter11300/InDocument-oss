/**
 * 統一編號查詢 — 接經濟部商工登記公示資料 API。
 *
 * 兩個 dataset：
 *   - 公司登記資料 (5F64D864-61CB-4D0D-8AD9-492047CC1EA6)：有限公司、股份有限公司
 *   - 商業登記資料 (8B4F2C77-99F6-414A-A89B-7DD473C0F5DB)：個人/獨資商號（小吃店、攤販）
 *
 * 餐飲業供應商兩種都有，先查公司、找不到查商業。
 *
 * Rate limit：經濟部沒有公開 quota，但避免濫用，server-side cache 1 小時（in-memory）。
 * 失敗策略：3s timeout + 1 retry，失敗回 null（前端 graceful fallback 到手填）。
 */

import { isValidTaiwanTaxId } from '../extract/validators';

export interface TaxIdLookupResult {
  taxId: string;
  source: 'company' | 'business'; // 公司 / 商業
  name: string;
  /** 負責人 / 代表人 */
  responsibleName: string | null;
  /** 公司登記地址 / 營業所在地 */
  address: string | null;
  /** 公司現況描述（核准設立、解散、撤銷登記等） */
  status: string | null;
  /** 資本額（公司）/ 資本額（商業，單位「元」） */
  capital: number | null;
  /** 設立日期 ISO YYYY-MM-DD */
  setupDate: string | null;
}

interface CompanyApiRow {
  Business_Accounting_NO?: string;
  Company_Name?: string;
  Responsible_Name?: string;
  Company_Location?: string;
  Company_Status_Desc?: string;
  Capital_Stock_Amount?: string | number;
  Company_Setup_Date?: string; // 民國年 YYYMMDD（例 1100131）
}

interface BusinessApiRow {
  Business_Accounting_NO?: string;
  Business_Name?: string;
  Responsible_Name?: string;
  Business_Address?: string;
  Business_Current_Status?: string;
  Capital_Amount?: string | number;
  Register_Date?: string;
}

const COMPANY_API = 'https://data.gcis.nat.gov.tw/od/data/api/5F64D864-61CB-4D0D-8AD9-492047CC1EA6';
const BUSINESS_API = 'https://data.gcis.nat.gov.tw/od/data/api/8B4F2C77-99F6-414A-A89B-7DD473C0F5DB';

const TIMEOUT_MS = 3000;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hr
const MAX_CACHE_ENTRIES = 2000;

interface CacheEntry {
  result: TaxIdLookupResult | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function setCache(key: string, result: TaxIdLookupResult | null): void {
  const now = Date.now();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(k);
    }
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, { result, expiresAt: now + CACHE_TTL_MS });
}

/** 民國年 YYYMMDD → 西元 YYYY-MM-DD；非預期格式回 null */
function rocToIso(roc: string | undefined | null): string | null {
  if (!roc) return null;
  const m = /^(\d{2,3})(\d{2})(\d{2})$/.exec(roc);
  if (!m) return null;
  const y = parseInt(m[1], 10) + 1911;
  return `${y}-${m[2]}-${m[3]}`;
}

function toNumberOrNull(v: string | number | undefined | null): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[, ]/g, ''));
  return Number.isFinite(n) ? n : null;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
  } finally {
    clearTimeout(t);
  }
}

async function tryFetchJson<T>(url: string): Promise<T[] | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, TIMEOUT_MS);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? (data as T[]) : null;
      }
      // 5xx 視為 transient，retry；4xx 視為固定錯（壞 query）直接 abort
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return null;
    } catch {
      // network error / timeout：retry 一次
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return null;
    }
  }
  return null;
}

/**
 * 查詢統編。先試公司、找不到試商業。
 * 回 null 代表「真的查不到」或「上游服務暫時失靈」（兩種前端 UX 一樣，都是 graceful fallback 手填）。
 */
export async function lookupTaxId(taxId: string): Promise<TaxIdLookupResult | null> {
  if (!isValidTaiwanTaxId(taxId)) return null;

  const cached = cache.get(taxId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  // 1. 公司登記
  const companyUrl = `${COMPANY_API}?$format=json&$filter=Business_Accounting_NO eq '${taxId}'&$skip=0&$top=1`;
  const companyRows = await tryFetchJson<CompanyApiRow>(companyUrl);
  if (companyRows && companyRows.length > 0) {
    const row = companyRows[0];
    const result: TaxIdLookupResult = {
      taxId,
      source: 'company',
      name: row.Company_Name?.trim() ?? '',
      responsibleName: row.Responsible_Name?.trim() || null,
      address: row.Company_Location?.trim() || null,
      status: row.Company_Status_Desc?.trim() || null,
      capital: toNumberOrNull(row.Capital_Stock_Amount),
      setupDate: rocToIso(row.Company_Setup_Date),
    };
    setCache(taxId, result);
    return result;
  }

  // 2. 商業登記（個人/獨資）
  const businessUrl = `${BUSINESS_API}?$format=json&$filter=Business_Accounting_NO eq '${taxId}'&$skip=0&$top=1`;
  const businessRows = await tryFetchJson<BusinessApiRow>(businessUrl);
  if (businessRows && businessRows.length > 0) {
    const row = businessRows[0];
    const result: TaxIdLookupResult = {
      taxId,
      source: 'business',
      name: row.Business_Name?.trim() ?? '',
      responsibleName: row.Responsible_Name?.trim() || null,
      address: row.Business_Address?.trim() || null,
      status: row.Business_Current_Status?.trim() || null,
      capital: toNumberOrNull(row.Capital_Amount),
      setupDate: rocToIso(row.Register_Date),
    };
    setCache(taxId, result);
    return result;
  }

  // 3. 都查不到 → 也 cache（避免短時間重複查同個不存在的統編打死上游）
  setCache(taxId, null);
  return null;
}

// 測試用：清快取
export function _clearCacheForTesting(): void {
  cache.clear();
}
