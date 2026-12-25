/**
 * Gemini SDK shared helpers (retryability, JSON wrapper stripping, timeout).
 */

export function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; message?: string };
  if (e.status && (e.status >= 500 || e.status === 429)) return true;
  const m = e.message ?? '';
  if (/\[(429|5\d\d) /.test(m)) return true;
  if (
    m.includes('timeout') ||
    m.includes('Service Unavailable') ||
    m.includes('high demand') ||
    m.includes('overloaded') ||
    m.includes('quota')
  ) {
    return true;
  }
  return false;
}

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

export function withTimeout<T>(p: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
