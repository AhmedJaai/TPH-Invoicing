import { describe, expect, it } from "vitest";
import type { CashNeedRow, CashNeedRowKey } from "./cash-need";
import { safeDraw } from "./safe-draw";

const row = (key: CashNeedRowKey, cells: (number | null)[], estimate = false): CashNeedRow => ({
  key, label: key, hint: "", cells: cells.map((minor) => ({ minor, estimate })), totalMinor: cells.reduce<number>((s, c) => s + (c ?? 0), 0),
});
const plan = {
  months: ["2026-12", "2027-01", "2027-02"], unknown: [] as string[],
  rows: [row("SUPPLIERS", [110_40, 36_799_96, 36_799_96], true), row("PAYROLL", [23_611_14, 25_250_00, 25_250_00]), row("FIXED", [0, 2_100_00, 47_500_00]), row("DIVIDEND", [85_000_00, 0, 0])],
};
const base = { today: "2026-12-23", balanceMinor: 368_469_65, balanceAsOf: "2026-12-20", floorMinor: null, plan, depositsLowMinor: 140_395_00 };

describe("safeDraw — كم أستطيع أن أسحب بأمان", () => {
  it("الرصيدُ ناقصاً كلَّ ما يخرج حتى آخر الخطّة — والسطورُ تجمع إلى الفرق", () => {
    const d = safeDraw(base);
    const need = plan.rows.reduce((s, r) => s + r.totalMinor, 0);
    expect(d.safeMinor).toBe(368_469_65 - need);
    expect(d.less.reduce((s, l) => s + l.minor, 0)).toBe(need);
    expect(d.throughMonth).toBe("2027-02");
    /* الزيادةُ من شهرٍ كامل بلا توزيع الأرباح */
    expect(d.monthlyGainMinor).toBe(140_395_00 - Math.round((36_799_96 * 2 + 25_250_00 * 2 + 2_100_00 + 47_500_00) / 2));
  });

  it("الحدُّ الأدنى يُطرح، وما لا يفيض صفرٌ بما ينقصه — لا رقمٌ سالب", () => {
    const d = safeDraw({ ...base, floorMinor: 200_000_00 });
    expect(d.safeMinor).toBe(0);
    expect(d.shortMinor).toBe(200_000_00 - safeDraw(base).safeMinor!);
    expect(d.less.at(-1)).toMatchObject({ key: "FLOOR", minor: 200_000_00 });
  });

  it("بلا رصيدٍ، أو برصيدٍ قديم، أو ببندٍ مجهول: لا جواب", () => {
    expect(safeDraw({ ...base, balanceMinor: null })).toMatchObject({ safeMinor: null, blocked: "NO_BALANCE" });
    expect(safeDraw({ ...base, balanceAsOf: "2026-12-01" })).toMatchObject({ safeMinor: null, blocked: "STALE_BALANCE" });
    expect(safeDraw({ ...base, plan: { ...plan, unknown: ["الضريبة — يناير 2027"] } })).toMatchObject({ safeMinor: null, blocked: "UNKNOWN_NEED", unknown: ["الضريبة — يناير 2027"] });
  });

  it("شهرٌ ضعيف لا يغطّي حاجته: لا يُوعَد بزيادة", () => {
    expect(safeDraw({ ...base, depositsLowMinor: 50_000_00 }).monthlyGainMinor).toBeNull();
    expect(safeDraw({ ...base, depositsLowMinor: null }).monthlyGainMinor).toBeNull();
  });
});
