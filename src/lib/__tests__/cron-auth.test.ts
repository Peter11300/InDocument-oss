import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ CRON_SECRET: undefined as string | undefined }));
vi.mock('@/lib/env', () => ({ env }));

import { isCronRequest } from '../api/cron-auth';

const request = (secret?: string) =>
  new NextRequest('http://localhost/api/cron/drive-sync', { method: 'POST', headers: secret === undefined ? {} : { 'x-cron-secret': secret } });

describe('isCronRequest', () => {
  it('密鑰完全相同才放行', () => {
    env.CRON_SECRET = 'a-long-cron-secret';
    expect(isCronRequest(request('a-long-cron-secret'))).toBe(true);
  });

  it.each([
    ['沒帶', undefined],
    ['空字串', ''],
    ['一樣長但不同', 'a-long-cron-secreT'],
    ['只有前半段', 'a-long'],
    ['後面多一截', 'a-long-cron-secret-x'],
  ])('%s → 拒絕，不可丟例外', (_name, given) => {
    env.CRON_SECRET = 'a-long-cron-secret';
    expect(isCronRequest(request(given))).toBe(false);
  });

  it.each([undefined, ''])('伺服器沒設定 CRON_SECRET（%j）→ 一律拒絕', (configured) => {
    env.CRON_SECRET = configured;
    expect(isCronRequest(request(''))).toBe(false);
    expect(isCronRequest(request('undefined'))).toBe(false);
  });
});
