import { describe, it, expect, afterEach, vi } from 'vitest';
import { ApiError, serverError } from '../api/response';

describe('ApiError', () => {
  it('攜帶 code、status、details 可被 withAuth 攔截', () => {
    const e = new ApiError('OVERPAY', '超額', 400, { foo: 'bar' });
    expect(e.code).toBe('OVERPAY');
    expect(e.status).toBe(400);
    expect(e.message).toBe('超額');
    expect(e.details).toEqual({ foo: 'bar' });
    expect(e.name).toBe('ApiError');
    expect(e).toBeInstanceOf(Error);
  });

  it('預設 status 為 400', () => {
    expect(new ApiError('X', 'msg').status).toBe(400);
  });
});

describe('serverError', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('production 不外洩錯誤訊息給用戶端', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const res = serverError(new Error('SELECT * FROM users WHERE secret=...'));
    const body = await res.json();
    expect(body.error.message).toBe('伺服器錯誤');
    expect(body.error.message).not.toContain('SELECT');
  });

  it('非 production 顯示原始錯誤訊息便於除錯', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const res = serverError(new Error('boom'));
    const body = await res.json();
    expect(body.error.message).toBe('boom');
  });

  it('非 Error 物件回固定訊息', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const res = serverError('plain string');
    const body = await res.json();
    expect(body.error.message).toBe('伺服器錯誤');
  });
});
