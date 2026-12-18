import { vi } from 'vitest';

vi.mock('@/lib/auth.config', () => ({ authConfig: { providers: [], callbacks: {} } }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null), handlers: {}, signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/env', () => ({
  env: new Proxy({}, {
    get: (_t, k: string) => k === 'NODE_ENV' ? (process.env.NODE_ENV ?? 'test') : (process.env[k] ?? ''),
  }),
}));
vi.mock('@/lib/require-user', () => {
  class UnauthorizedError extends Error { constructor(m = 'Unauthorized') { super(m); this.name = 'UnauthorizedError'; } }
  return {
    UnauthorizedError,
    requireUser: vi.fn(async () => {
      const u = (globalThis as any).__testUser;
      if (!u) throw new UnauthorizedError('No test user');
      return u;
    }),
  };
});

/** GET /api/health — DB ping，給 UptimeRobot 用，不需登入 */
import { describe, it, expect } from 'vitest';
import { GET } from '@/app/api/health/route';

describe('GET /api/health', () => {
  it('DB up → 200 { ok:true, db:"up" }', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, db: 'up' });
  });
});
