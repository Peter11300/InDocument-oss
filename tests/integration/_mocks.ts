/**
 * 給每個整合測試檔最頂端 import（用 side effect 觸發 vi.mock）。
 *
 * vi.mock 必須與 import 在同一檔才會被 vitest hoist。setupFiles 內的 vi.mock
 * 對其他 test file 不生效。所以這裡用 `vi.mock` + 定義 factory，每個 test file
 * 只要 `import './_mocks'` 在頂端即可。
 *
 * （這裡的 vi.mock 因為與 test file 不同檔，無法 hoist；我們改用「每個 test file
 * 自己在頂端 vi.mock」的方式，並只把 factory 邏輯與 helper 放這裡分享。）
 */
import { vi } from 'vitest';

export class MockUnauthorizedError extends Error {
  constructor(msg = 'Unauthorized') {
    super(msg);
    this.name = 'UnauthorizedError';
  }
}

export const requireUserMockFactory = () => ({
  UnauthorizedError: MockUnauthorizedError,
  requireUser: vi.fn(async () => {
    const u = (globalThis as any).__testUser;
    if (!u) throw new MockUnauthorizedError('No test user; call setTestUser/createUser first');
    return u;
  }),
});

export const envMockFactory = () => ({
  env: new Proxy(
    {},
    {
      get: (_target, key: string) =>
        key === 'NODE_ENV'
          ? process.env.NODE_ENV ?? 'test'
          : process.env[key] ?? '',
    },
  ),
});

export const authConfigMockFactory = () => ({
  authConfig: { providers: [], callbacks: {} },
});

export const authMockFactory = () => ({
  auth: vi.fn(async () => null),
  handlers: {},
  signIn: vi.fn(),
  signOut: vi.fn(),
});
