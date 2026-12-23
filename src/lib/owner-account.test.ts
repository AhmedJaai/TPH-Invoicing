import { describe, expect, it } from "vitest";
import { buildOwnerAccount, signedMinor, type OwnerEntry } from "./owner-account";

const e = (id: string, day: string, kind: OwnerEntry["kind"], amountMinor: number): OwnerEntry =>
  ({ id, day, kind, amountMinor, label: id, href: "/bank" });

describe("buildOwnerAccount", () => {
  it("ما دفعه وأدخله له، وما أخذه عليه", () => {
    expect(signedMinor({ kind: "PAID_FOR_CAFE", amountMinor: 100 })).toBe(100);
    expect(signedMinor({ kind: "PUT_IN", amountMinor: 100 })).toBe(100);
    expect(signedMinor({ kind: "TOOK_OUT", amountMinor: 100 })).toBe(-100);
  });

  it("الرصيد الجاري بترتيب الأيّام، والعرض الأحدث أوّلاً", () => {
    const a = buildOwnerAccount([
      e("c", "2026-03-10", "TOOK_OUT", 5000_00),
      e("a", "2026-01-05", "PAID_FOR_CAFE", 1200_50),
      e("b", "2026-02-01", "PUT_IN", 3000_00),
    ]);
    expect(a.lines.map((l) => [l.id, l.balanceMinor])).toEqual([["c", -799_50], ["b", 4200_50], ["a", 1200_50]]);
    expect(a.balanceMinor).toBe(-799_50);
    expect(a.paidForCafeMinor).toBe(1200_50);
    expect(a.putInMinor).toBe(3000_00);
    expect(a.tookOutMinor).toBe(5000_00);
    expect(a.paidForCafeMinor + a.putInMinor - a.tookOutMinor).toBe(a.balanceMinor);
  });

  it("السنوات كلّ بصافيها، ومجموعها الرصيد", () => {
    const a = buildOwnerAccount([
      e("a", "2025-12-30", "TOOK_OUT", 1000_00),
      e("b", "2026-01-02", "PUT_IN", 400_00),
      e("c", "2026-06-02", "TOOK_OUT", 100_00),
    ]);
    expect(a.years).toEqual([
      { year: "2026", paidForCafeMinor: 0, putInMinor: 400_00, tookOutMinor: 100_00, passedOnMinor: 0, netMinor: 300_00 },
      { year: "2025", paidForCafeMinor: 0, putInMinor: 0, tookOutMinor: 1000_00, passedOnMinor: 0, netMinor: -1000_00 },
    ]);
    expect(a.years.reduce((s, y) => s + y.netMinor, 0)).toBe(a.balanceMinor);
  });

  it("بلا قيود لا سطور ولا سنوات", () => {
    const a = buildOwnerAccount([]);
    expect(a.lines).toEqual([]);
    expect(a.years).toEqual([]);
  });

  it("شهراً بشهر برصيد آخر الشهر الجاري", () => {
    const e = (id: string, day: string, kind: OwnerEntry["kind"], amountMinor: number): OwnerEntry => ({ id, day, kind, amountMinor, label: id, href: "/" });
    const a = buildOwnerAccount([e("a", "2026-10-03", "PUT_IN", 1000), e("b", "2026-10-20", "TOOK_OUT", 300), e("c", "2026-11-02", "TOOK_OUT", 900)]);
    expect(a.months.map((m) => [m.month, m.netMinor, m.endBalanceMinor, m.count])).toEqual([["2026-11", -900, -200, 1], ["2026-10", 700, 700, 2]]);
  });

  it("ما حوّله لنفسه ثمّ دفعه رواتب لا يُعدّ عليه، ويُقال كم هو", () => {
    const a = buildOwnerAccount([
      e("t", "2026-11-27", "TOOK_OUT", 1_500_00),
      e("s", "2026-11-27", "PASSED_ON", 12_005_61),
      e("p", "2026-11-28", "PAID_FOR_CAFE", 500_00),
    ]);
    expect(a.balanceMinor).toBe(-1_000_00);
    expect([a.tookOutMinor, a.passedOnMinor]).toEqual([1_500_00, 12_005_61]);
    expect(a.months[0]).toMatchObject({ tookOutMinor: 1_500_00, passedOnMinor: 12_005_61, netMinor: -1_000_00, endBalanceMinor: -1_000_00, count: 3 });
    /* سطرُه يُرى في مكانه، والرصيدُ بعده كما كان قبله */
    expect(a.lines.map((l) => [l.id, l.balanceMinor])).toEqual([["p", -1_000_00], ["t", -1_500_00], ["s", 0]]);
  });
});
