/**
 * 帳本並發協定的模型檢查：列舉「三個請求同時進行」的所有交錯（不是抽樣），每個可達狀態都驗不變量。
 *
 * 每個請求照 route handler 拆成幾個不可分割的步驟（一句 SQL = 一步）；FOR UPDATE 拿不到鎖就不能前進。
 * 寫入立刻可見（比 READ COMMITTED 寬鬆，可達狀態只多不少），所以「新協定沒有反例」的結論是保守的。
 * 舊協定保留在這裡當對照：檢查器必須能找出它的反例，否則代表檢查器本身沒在檢查。
 *
 * 範圍：1 張單、最多 3 個並行請求、小額整數。金額無上界的部分由 scripts/proofs/invariants.py（Z3）證明。
 * ⚠️ 模型是照程式轉寫的：改了 payments／void／confirm-draft／PATCH 的加鎖方式，這裡要一起改。
 */
import { describe, expect, it } from 'vitest';

interface State {
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  discarded: boolean;
  items: number; // 品項重算出的總額
  total: number;
  paid: number;
  version: number; // updatedAt
  payments: Array<{ id: string; amount: number }>;
  lock: number | null; // 持有列鎖的請求
}
type Local = Record<string, number | string | boolean | undefined>;
/** null = 卡住（等鎖）；'end' = 結束並釋放鎖 */
type Step = (s: State, me: number, l: Local) => { s: State; l?: Local; end?: boolean } | null;
type Op = { name: string; steps: Step[] };

const lock: Step = (s, me) => (s.lock === null || s.lock === me ? { s: { ...s, lock: me } } : null);
/** 沒有先 FOR UPDATE 的 UPDATE 也要等別人的列鎖 */
const free = (s: State, me: number) => s.lock === null || s.lock === me;
const done = (s: State) => ({ s: { ...s, lock: null }, end: true });
const sum = (ps: State['payments']) => ps.reduce((a, p) => a + p.amount, 0);

const pay = (amount: number): Op => ({
  name: `pay${amount}`,
  steps: [
    lock,
    (s, me) => {
      if (s.status !== 'CONFIRMED' || s.paid + amount > s.total) return done(s);
      return { s: { ...s, payments: [...s.payments, { id: `n${me}`, amount }] } };
    },
    (s) => done({ ...s, paid: s.paid + amount, version: s.version + 1 }),
  ],
});
const unpay = (id: string): Op => ({
  name: `unpay ${id}`,
  steps: [
    (s) => {
      const p = s.payments.find((x) => x.id === id);
      return p ? { s, l: { amount: p.amount } } : { s, end: true };
    },
    lock,
    (s) => (s.payments.some((x) => x.id === id) ? { s: { ...s, payments: s.payments.filter((x) => x.id !== id) } } : done(s)),
    (s, _me, l) => done({ ...s, paid: s.paid - (l.amount as number), version: s.version + 1 }),
  ],
});
const voidPo: Op = {
  name: 'void',
  steps: [
    lock,
    (s) => (s.status === 'CANCELLED' ? done(s) : { s: { ...s, payments: [] } }),
    (s) => done({ ...s, status: 'CANCELLED', paid: 0, version: s.version + 1 }),
  ],
};
const confirm: Op = {
  name: 'confirm',
  steps: [
    lock,
    (s) => {
      if (s.status !== 'PENDING' || s.discarded || s.items <= 0) return done(s);
      return done({ ...s, status: 'CONFIRMED', total: s.items, version: s.version + 1 });
    },
  ],
};
const discard: Op = {
  name: 'discard',
  steps: [(s, me) => (!free(s, me) ? null : s.status === 'PENDING' && !s.discarded ? { s: { ...s, discarded: true, version: s.version + 1 }, end: true } : { s, end: true })],
};
const edit = (items: number): Op => ({
  name: `edit${items}`,
  steps: [
    (s) => (s.status === 'PENDING' && items >= s.paid ? { s, l: { v: s.version, d: s.discarded } } : { s, end: true }),
    (s, me, l) => {
      if (!free(s, me)) return null;
      if (s.status !== 'PENDING' || s.version !== l.v || s.discarded !== l.d) return { s, end: true };
      return { s: { ...s, items, total: items, version: s.version + 1 }, end: true };
    },
  ],
});

// ---- 2026-12-20 以前的協定 ----
const oldUnpay = (id: string): Op => ({
  name: `old unpay ${id}`,
  steps: [
    (s) => {
      const p = s.payments.find((x) => x.id === id);
      return p ? { s, l: { amount: p.amount, paid: s.paid } } : { s, end: true };
    },
    (s, me, l) => (free(s, me) ? { s: { ...s, lock: me, paid: (l.paid as number) - (l.amount as number) } } : null),
    (s) => done({ ...s, payments: s.payments.filter((x) => x.id !== id) }),
  ],
});
const oldVoid: Op = {
  name: 'old void',
  steps: [
    (s) => (s.status === 'CANCELLED' ? { s, end: true } : { s, l: { ids: s.payments.map((p) => p.id).join() } }),
    (s, me, l) =>
      free(s, me)
        ? done({ ...s, status: 'CANCELLED', paid: 0, payments: s.payments.filter((p) => !(l.ids as string).split(',').includes(p.id)) })
        : null,
  ],
};
const oldConfirm: Op = { name: 'old confirm', steps: [lock, (s) => done(s.status === 'PENDING' && !s.discarded ? { ...s, status: 'CONFIRMED', total: s.items } : s)] };

function violation(s: State): string | null {
  if (s.lock !== null) return null; // 交易進行中，尚未 commit
  if (s.paid !== sum(s.payments)) return `I1 paid=${s.paid} 付款合計=${sum(s.payments)}`;
  if (s.paid < 0 || s.paid > s.total) return `I2 paid=${s.paid} total=${s.total}`;
  if (s.status === 'CANCELLED' && s.payments.length > 0) return 'I3 作廢單上有付款';
  if (s.status === 'CONFIRMED' && (s.total <= 0 || s.total !== s.items)) return `I4 total=${s.total} 品項=${s.items}`;
  if (s.status === 'CONFIRMED' && s.discarded) return 'I5 已確認又已捨棄';
  return null;
}

/** 廣度優先走完所有交錯；回傳探索的狀態數與（若有）最短反例 */
function explore(init: State, ops: Op[]) {
  type Node = { s: State; pc: number[]; l: Local[] };
  const start: Node = { s: init, pc: ops.map(() => 0), l: ops.map(() => ({})) };
  const seen = new Set<string>([JSON.stringify(start)]);
  let frontier: Array<{ n: Node; trace: string[] }> = [{ n: start, trace: [] }];
  while (frontier.length > 0) {
    const next: typeof frontier = [];
    for (const { n, trace } of frontier) {
      const bad = violation(n.s);
      if (bad) return { states: seen.size, counterexample: [...trace, bad] };
      let progressed = false;
      ops.forEach((op, i) => {
        if (n.pc[i] >= op.steps.length) return;
        const r = op.steps[n.pc[i]](n.s, i, n.l[i]);
        if (!r) return;
        progressed = true;
        const m: Node = {
          s: r.s,
          pc: n.pc.map((x, j) => (j === i ? (r.end ? op.steps.length : x + 1) : x)),
          l: n.l.map((x, j) => (j === i ? { ...x, ...r.l } : x)),
        };
        const k = JSON.stringify(m);
        if (!seen.has(k)) {
          seen.add(k);
          next.push({ n: m, trace: [...trace, `${op.name}#${n.pc[i]}`] });
        }
      });
      if (!progressed && ops.some((op, i) => n.pc[i] < op.steps.length)) return { states: seen.size, counterexample: [...trace, '死結'] };
    }
    frontier = next;
  }
  return { states: seen.size, counterexample: null as string[] | null };
}

const base = { discarded: false, version: 0, lock: null } as const;
const INITIAL: State[] = [
  { ...base, status: 'CONFIRMED', items: 5, total: 5, paid: 0, payments: [] },
  { ...base, status: 'CONFIRMED', items: 5, total: 5, paid: 4, payments: [{ id: 'a', amount: 1 }, { id: 'b', amount: 3 }] },
  { ...base, status: 'PENDING', items: 4, total: 4, paid: 0, payments: [] },
  { ...base, status: 'PENDING', items: 0, total: 0, paid: 0, payments: [] },
  { ...base, status: 'PENDING', items: 4, total: 4, paid: 0, discarded: true, payments: [] },
];
const triples = (ops: Op[]) => ops.flatMap((a, i) => ops.slice(i).flatMap((b, j) => ops.slice(i + j).map((c) => [a, b, c])));

describe('帳本並發協定（窮舉）', () => {
  it('現行協定：任三個請求的所有交錯都維持 I1–I5，且不會死結', () => {
    const ops = [pay(1), pay(3), pay(5), unpay('a'), unpay('b'), voidPo, confirm, discard, edit(0), edit(2), edit(7)];
    let states = 0;
    for (const init of INITIAL) {
      for (const combo of triples(ops)) {
        const r = explore(init, combo);
        states += r.states;
        expect({ ops: combo.map((o) => o.name), cex: r.counterexample }).toMatchObject({ cex: null });
      }
    }
    expect(states).toBeGreaterThan(10_000); // 防空跑：實際約 35,000
  });

  it.each([
    ['同時刪兩筆付款少扣一筆', INITIAL[1], [oldUnpay('a'), oldUnpay('b')], 'I1'],
    ['作廢期間新增的付款留在作廢單上', INITIAL[0], [oldVoid, pay(1)], 'I'],
    ['0 元草稿被確認', INITIAL[3], [oldConfirm], 'I4'],
  ] as const)('檢查器有效：舊協定找得到反例——%s', (_n, init, ops, code) => {
    const r = explore(init, [...ops]);
    expect(r.counterexample?.at(-1)).toContain(code);
  });
});
