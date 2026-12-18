/**
 * Taiwan Business Accounting Number (統一編號) lookup via MOEA GCIS Open Data API.
 * Queries Company Registry first, then Business Registry (for sole proprietorships).
 */

import { isValidTaiwanTaxId } from './validators.js';

export interface TaxIdLookupResult {
  taxId: string;
  source: 'company' | 'business';
  name: string;
  responsibleName: string | null;
  address: string | null;
  status: string | null;
  capital: number | null;
  setupDate: string | null;
}

interface CompanyApiRow {
  Business_Accounting_NO?: string;
  Company_Name?: string;
  Responsible_Name?: string;
  Company_Location?: string;
  Company_Status_Desc?: string;
  Capital_Stock_Amount?: string | number;
  Company_Setup_Date?: string;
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

const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000;

interface CacheEntry {
  result: TaxIdLookupResult | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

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

async function tryFetchJson<T>(url: string, timeoutMs: number): Promise<T[] | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? (data as T[]) : null;
      }
      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return null;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return null;
    }
  }
  return null;
}

export interface LookupTaxIdOptions {
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export async function lookupTaxId(
  taxId: string,
  options: LookupTaxIdOptions = {},
): Promise<TaxIdLookupResult | null> {
  if (!isValidTaiwanTaxId(taxId)) return null;

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;

  const cached = cache.get(taxId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const companyUrl = `${COMPANY_API}?$format=json&$filter=Business_Accounting_NO eq '${taxId}'&$skip=0&$top=1`;
  const companyRows = await tryFetchJson<CompanyApiRow>(companyUrl, timeoutMs);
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
    cache.set(taxId, { result, expiresAt: Date.now() + cacheTtlMs });
    return result;
  }

  const businessUrl = `${BUSINESS_API}?$format=json&$filter=Business_Accounting_NO eq '${taxId}'&$skip=0&$top=1`;
  const businessRows = await tryFetchJson<BusinessApiRow>(businessUrl, timeoutMs);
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
    cache.set(taxId, { result, expiresAt: Date.now() + cacheTtlMs });
    return result;
  }

  cache.set(taxId, { result: null, expiresAt: Date.now() + cacheTtlMs });
  return null;
}

export function clearTaxIdLookupCache(): void {
  cache.clear();
}
