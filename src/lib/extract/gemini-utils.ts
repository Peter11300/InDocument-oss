/**
 * Gemini SDK 共用 helpers — 給 text extractor 與 vision extractor 共用。
 *
 * 拆出來原因：兩個 extractor 都需要相同 retry / timeout / JSON 清理邏輯，
 * 之前只有 text extractor 有，新增 einvoice-vision 時順手抽出。
 */

/**
 * 判斷錯誤是否為 Google 上游額度／限流錯誤（429 / RESOURCE_EXHAUSTED / quota）。
 * 這類錯誤「絕不重試」，應直接觸發冷卻熔斷，避免浪費額度或進入付費超額。
 */
export function isGeminiQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; message?: string };
  if (e.status === 429) return true;
  const m = (e.message ?? '').toLowerCase();
  return (
    m.includes('[429 ') ||
    m.includes('429 too many requests') ||
    m.includes('resource_exhausted') ||
    m.includes('quota')
  );
}

/**
 * 判斷錯誤是否可重試（僅限暫時性 5xx / timeout / overload，排除 429 額度錯誤）。
 * GoogleGenerativeAI SDK 把 status 嵌入 message 字串而非 e.status，需 regex 解。
 */
export function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (isGeminiQuotaError(err)) return false;
  const e = err as { status?: number; message?: string };
  if (e.status && e.status >= 500) return true;
  const m = e.message ?? '';
  if (/\[5\d\d /.test(m)) return true;
  if (
    m.includes('timeout') ||
    m.includes('Service Unavailable') ||
    m.includes('high demand') ||
    m.includes('overloaded')
  ) {
    return true;
  }
  return false;
}

/**
 * 剝 markdown code fence（```json ... ```）與 thinking prefix，
 * 截出最外層 { ... } 範圍。
 */
export function stripJsonWrapper(text: string): string {
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    t = t.slice(start, end + 1);
  }
  return t;
}

/**
 * Promise timeout wrapper：超時 reject。
 */
export function withTimeout<T>(p: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms),
    ),
  ]);
}
