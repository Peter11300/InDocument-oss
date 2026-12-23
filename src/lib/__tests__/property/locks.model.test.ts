/**
 * 「先鎖再比對」協定的窮舉：Drive 授權標記。
 *
 * 範圍：兩輪同步加一次登入，共 3 個並行請求，列舉所有交錯。鎖視為「FOR UPDATE 到 commit」，
 * 一句 SQL 視為原子；沒有涵蓋程序在交易中途死掉（資料庫會整筆回滾）。
 * 模型是照程式轉寫的，最下面的守門測試在程式拿掉鎖或比對時會先紅。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type Local = Record<string, unknown>;
type Step<S> = (s: S, l: Local) => { s: S; l: Local; end?: boolean } | null; // null = 等鎖

/** 走完所有交錯；回傳破壞結束條件的最短步驟，沒有就是 null */
function explore<S>(init: S, procs: Record<string, Step<S>[]>, final: (s: S) => boolean) {
  const names = Object.keys(procs);
  const queue = [{ s: init, pc: names.map(() => 0), l: names.map((): Local => ({})), trace: [] as string[] }];
  const seen = new Set<string>();
  for (const node of queue) {
    const active = names.map((_, p) => p).filter((p) => node.pc[p] < procs[names[p]].length);
    if (active.length === 0 && !final(node.s)) return { counterexample: node.trace, states: seen.size };
    let moved = active.length === 0;
    for (const p of active) {
      const steps = procs[names[p]];
      const r = steps[node.pc[p]](node.s, node.l[p]);
      if (!r) continue;
      moved = true;
      const next = {
        s: r.s,
        pc: node.pc.map((v, i) => (i === p ? (r.end ? steps.length : v + 1) : v)),
        l: node.l.map((v, i) => (i === p ? r.l : v)),
        trace: [...node.trace, `${names[p]}#${node.pc[p] + 1}`],
      };
      const key = JSON.stringify([next.s, next.pc, next.l]);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(next);
      }
    }
    if (!moved) return { counterexample: [...node.trace, '死結'], states: seen.size };
  }
  return { counterexample: null, states: seen.size };
}

// ---------------- Drive 授權：lib/drive/oauth-client.ts:markAuthInvalid ↔ lib/auth.ts:signIn ----------------

interface AuthState { token: 'expired' | 'fresh'; invalid: boolean; locked: boolean }
const AUTH: AuthState = { token: 'expired', invalid: false, locked: false };

const login: Step<AuthState>[] = [
  (s, l) => (s.locked ? null : { s: { ...s, token: 'fresh' }, l }), // account.update
  (s, l) => ({ s: { ...s, invalid: false }, l }), // user.update
];
const readToken: Step<AuthState> = (s) => ({ s, l: { used: s.token } });
/** Google 只會拒絕過期的那把 */
const callGoogle: Step<AuthState> = (s, l) => (l.used === 'expired' ? { s, l } : { s, l, end: true });
const mark: Step<AuthState> = (s, l) => ({ s: { ...s, invalid: true }, l });
const unlock: Step<AuthState> = (s, l) => ({ s: { ...s, locked: false }, l });

const syncNow = [
  readToken,
  callGoogle,
  ((s, l) => (s.locked ? null : s.token === l.used ? { s: { ...s, locked: true }, l } : { s, l, end: true })) as Step<AuthState>, // SELECT … FOR UPDATE
  mark,
  unlock,
];
const syncUnconditional = [readToken, callGoogle, mark];
const syncCheckWithoutLock = [
  readToken,
  callGoogle,
  ((s, l) => (s.token === l.used ? { s, l } : { s, l, end: true })) as Step<AuthState>,
  mark,
];
const loginSticks = (s: AuthState) => s.token === 'fresh' && !s.invalid;

describe('Drive 授權標記（窮舉）', () => {
  it('不論兩輪同步與登入怎麼交錯，重新登入後都不會停在「失效」', () => {
    const r = explore(AUTH, { 同步: syncNow, 另一輪: syncNow, 登入: login }, loginSticks);
    expect(r.counterexample).toBeNull();
    expect(r.states).toBeGreaterThan(50); // 防空跑
  });
  it.each([
    ['無條件標記（舊寫法）', syncUnconditional],
    ['有比對但沒有鎖', syncCheckWithoutLock],
  ])('檢查器有效：%s → 找得到反例', (_n, sync) => {
    expect(explore(AUTH, { 同步: sync, 登入: login }, loginSticks).counterexample).not.toBeNull();
  });
});

describe('模型與程式一致', () => {
  const src = (f: string) => readFileSync(path.resolve(__dirname, '../../..', f), 'utf8');
  it('授權：鎖住帳號、比對權杖，才標記；登入先改權杖、再清標記', () => {
    const markFn = src('lib/drive/oauth-client.ts').split('async function markAuthInvalid')[1];
    expect(markFn).toMatch(/"refresh_token" IS NOT DISTINCT FROM \$\{used\.refresh_token\}\s+FOR UPDATE[\s\S]+current\.length === 0\) return;[\s\S]+driveAuthInvalid: true/);
    expect(src('lib/auth.ts')).toMatch(/prisma\.account\.update\([\s\S]+refresh_token: account\.refresh_token[\s\S]+driveAuthInvalid: false/);
  });
});
