"""金額不變量的形式化證明（Z3，金額無上界）。

與 src/lib/__tests__/property/ledger.model.test.ts 分工：
  - 模型檢查：並發交錯（有限狀態、窮舉）→ 得到「每個操作等同於依序執行」。
  - 本檔：每個操作單獨執行時，對「任意」金額都維持不變量（歸納步），以及稅額捨入的界。

金額單位一律是「分」（整數）。執行：pip install z3-solver && python scripts/proofs/invariants.py
每條都是「證明反例不存在」（unsat）；最後的自我檢查確認拿掉條件後真的會找到反例。
"""
import sys
from z3 import And, If, Implies, Int, Ints, Not, Or, Solver, sat, unsat

failed = []


def check(name, claim, expect=unsat):
    s = Solver()
    s.set("timeout", 120_000)
    s.add(Not(claim))
    r = s.check()
    ok = r == expect
    print(f"{'OK  ' if ok else 'FAIL'} {name}" + (f"  反例 {s.model()}" if r == sat else ""))
    if not ok:
        failed.append(name)


# ---- 帳本：paid = 已付金額、S = 付款紀錄加總、T = 總額 ----
paid, S, T, a = Ints("paid S T a")
inv = And(paid == S, 0 <= paid, paid <= T)

check("登記付款 a（a > 0 且 paid + a ≤ T）維持 I1、I2",
      Implies(And(inv, a > 0, paid + a <= T), And(paid + a == S + a, 0 <= paid + a, paid + a <= T)))
# 刪除的那筆是現有付款之一，其餘付款都 > 0，所以 a ≤ S
check("刪除付款 a（0 < a ≤ S）維持 I1、I2",
      Implies(And(inv, a > 0, a <= S), And(paid - a == S - a, 0 <= paid - a, paid - a <= T)))
check("批次全額過帳（a = T − paid > 0）維持 I1、I2，且剛好付清",
      Implies(And(inv, a == T - paid, a > 0), And(T == S + a, 0 <= T)))
check("作廢（paid = S = 0）維持 I1、I2", Implies(inv, And(0 <= 0, 0 <= T)))


# ---- 稅額：half-up 捨入到分，稅率 = r / 10000 ----
def round_div(n, d):
    """n ≥ 0、d > 0 的四捨五入整數除法（Decimal.ROUND_HALF_UP）"""
    return (2 * n + d) / (2 * d)


def tax_dollars(n, d):
    """稅額 n/d（分）四捨五入到「元」，回傳仍以分表示"""
    return 100 * round_div(n, 100 * d)


G = Int("G")
for r in (0, 500):  # 系統提供的稅率：免稅、5%
    tax = tax_dollars(G * r, 10000 + r)  # 含稅反推
    sub = G - tax
    add = tax_dollars(G * r, 10000)  # 外加（G 是未稅額）
    back = sub + tax_dollars(sub * r, 10000)
    check(f"含稅 {r/100:g}%：稅額 ≥ 0、到元，且未稅額 ≥ 0", Implies(G >= 0, And(tax >= 0, tax % 100 == 0, sub >= 0)))
    check(f"含稅 {r/100:g}%：反推未稅再外加，誤差 ≤ 1 元", Implies(G >= 0, And(back - G <= 100, G - back <= 100)))
    check(f"外加 {r/100:g}%：稅額與未進位值相差 ≤ 0.5 元", Implies(G >= 0, And(2 * (add * 10000 - G * r) <= 1000000, 2 * (G * r - add * 10000) <= 1000000)))
    check(f"外加 {r/100:g}%：總額對未稅額單調不減", Implies(And(G >= 0, a >= 0), G + a + tax_dollars((G + a) * r, 10000) >= G + add))

# ---- 付款狀態：六種狀態對任意輸入恰好一個成立，且 PAID ⇔ 付清 ----
over = Int("overdue_days")
status = If(T <= 0, If(over > 0, 4, 5), If(paid >= T, 1, If(And(paid > 0, over > 0), 2, If(paid > 0, 3, If(over > 0, 4, 5)))))
check("已確認單（T > 0）：狀態 PAID ⇔ paid = T", Implies(And(inv, T > 0), (status == 1) == (paid == T)))
check("已確認單（T > 0）：不是 PAID ⇔ 會出現在應付帳款（paid < T）", Implies(And(inv, T > 0), (status != 1) == (paid < T)))

# ---- 自我檢查：拿掉修正的條件，反例必須出現（否則上面的證明是空的）----
check("[對照] 舊條件容許多付 0.01 → 找得到違反 I2 的反例",
      Implies(And(inv, a > 0, paid + a <= T + 1), paid + a <= T), expect=sat)
check("[對照] 允許 T = 0 的已確認單 → 未付卻不在應付帳款",
      Implies(inv, Or(status == 1, paid < T)), expect=sat)

sys.exit(1 if failed else 0)
