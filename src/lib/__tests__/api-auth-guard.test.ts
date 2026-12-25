import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 守門：middleware 對 /api/* 一律放行，所以路由忘了包 withAuth 就等於公開。
// 新路由不包 withAuth 會紅；真的不需要登入的，寫進 OPEN 並註明靠什麼擋。
const APP = join(__dirname, '../../app');
const METHODS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS';

/** 不靠登入的路由 → 檔案裡必須看得到的那道檢查 */
const OPEN: Record<string, string> = {
  'api/auth/[...nextauth]/route.ts': "from '@/lib/auth'", // Auth.js 自己的登入端點
  'api/health/route.ts': 'SELECT 1', // 健康檢查，不回任何業務資料
  'api/cron/drive-sync/route.ts': 'if (!isCronRequest(req))',
  // 測試用，正式環境一律 404
  'api/e2e-only/login/route.ts': "if (process.env.NODE_ENV === 'production')",
  'api/e2e-only/whoami/route.ts': "if (process.env.NODE_ENV === 'production')",
};

const FILES = readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .map((p) => p.replace(/\\/g, '/'))
  .filter((p) => /\.tsx?$/.test(p) && !p.includes('__tests__'))
  .map((path) => ({ path, text: readFileSync(join(APP, path), 'utf8') }));
const ROUTES = FILES.filter(({ path }) => /(^|\/)route\.tsx?$/.test(path));

/** 每個匯出的方法都直接寫成 `export const X = withAuth(...)` 才算有保護；其他寫法一律當成沒有 */
function isProtected(src: string): boolean {
  const mentioned = src.match(new RegExp(`^export\\b[^=\\n]*\\b(${METHODS})\\b`, 'gm')) ?? [];
  const wrapped = src.match(new RegExp(`^export const (${METHODS}) = withAuth[<(]`, 'gm')) ?? [];
  return wrapped.length > 0 && wrapped.length === mentioned.length;
}

describe('API 登入守門', () => {
  it('規則本身有效：掃得到路由，漏包一個方法就抓得到', () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(25);
    expect(isProtected('export const GET = withAuth(async () => {});')).toBe(true);
    expect(isProtected('export const GET = withAuth<{ id: string }>(async () => {});')).toBe(true);
    expect(isProtected('export async function GET() {}')).toBe(false);
    expect(isProtected('export const GET = withAuth(h);\nexport async function POST() {}')).toBe(false);
    expect(isProtected('export const GET = withAuth(h);\nexport { h as DELETE };')).toBe(false);
    expect(isProtected('// 不走 withAuth\nexport const GET = handler;')).toBe(false);
  });

  it('每支 API 都要登入，除非列在 OPEN', () => {
    expect(ROUTES.filter(({ path, text }) => !(path in OPEN) && !isProtected(text)).map(({ path }) => path)).toEqual([]);
  });

  it.each(Object.entries(OPEN))('%s 還在，而且有自己的檢查', (path, check) => {
    expect(ROUTES.find((r) => r.path === path)?.text ?? '（檔案不存在，請從 OPEN 移除）').toContain(check);
  });

  it('沒有 Server Action：它不經過 withAuth，要用的話先補上對應的守門', () => {
    expect(FILES.filter(({ text }) => /^\s*['"]use server['"]/m.test(text)).map(({ path }) => path)).toEqual([]);
  });
});
