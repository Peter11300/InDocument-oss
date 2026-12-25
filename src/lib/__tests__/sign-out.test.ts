import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ signOut: vi.fn(), getSession: vi.fn() }));
vi.mock('next-auth/react', () => auth);

import { signOutCompletely } from '../sign-out';

const location = { href: '/payables' };

beforeEach(() => {
  location.href = '/payables';
  vi.stubGlobal('window', { location });
  auth.signOut.mockReset().mockResolvedValue(undefined);
  auth.getSession.mockReset().mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());

describe('signOutCompletely', () => {
  it('確認已登出就回登入頁', async () => {
    await signOutCompletely();
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(location.href).toBe('/login');
  });

  it('登入 cookie 被晚到的回應寫回來 → 再登出一次，確認之後才離開', async () => {
    auth.getSession.mockResolvedValueOnce({ user: { id: 'u1' } });
    auth.signOut.mockImplementation(async () => expect(location.href).toBe('/payables'));
    await signOutCompletely();
    expect(auth.signOut).toHaveBeenCalledTimes(2);
    expect(location.href).toBe('/login');
  });

  it('一直登不出去也不會卡住', async () => {
    auth.getSession.mockResolvedValue({ user: { id: 'u1' } });
    await signOutCompletely();
    expect(auth.signOut).toHaveBeenCalledTimes(3);
    expect(location.href).toBe('/login');
  });
});
