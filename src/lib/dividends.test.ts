import { describe, expect, it } from "vitest";
import { dividendDues, dividendSummary, looksLikeDividend, type Distribution } from "./dividends";

const plan = (over: Partial<Distribution> = {}): Distribution => ({ id: "d1", amountMinor: 100_000_00, declaredOn: "2026-12-13", dueOn: null, note: null, ...over });
const out = (id: string, day: string, amountMinor: number) => ({ id, day, amountMinor });

describe("توزيع الأرباح: ما خرج وما بقي", () => {
  it("أوّلُ حوالةٍ تُنقص الباقي، والباقي يدخل «النقد القادم» بلا يومٍ مخترَع", () => {
    const s = dividendSummary([plan()], [out("a", "2026-12-13", 15_000_00)]);
    expect(s).toMatchObject({ paidMinor: 15_000_00, leftMinor: 85_000_00, beyondMinor: 0 });
    expect(dividendDues(s)).toEqual([{ id: "d1", amountMinor: 85_000_00, dueOn: null }]);
  });

  it("الأقدمُ أوّلاً، وما قبل الإعلان ليس منه، وما فوقه يُسمّى", () => {
    const s = dividendSummary(
      [plan({ id: "new", declaredOn: "2027-03-01", amountMinor: 10_000_00 }), plan({ id: "old", amountMinor: 20_000_00 })],
      [out("x", "2026-12-01", 3_000_00), out("y", "2027-03-05", 25_000_00), out("z", "2027-03-06", 9_000_00)],
    );
    expect(s.distributions.map((d) => [d.id, d.paidMinor, d.leftMinor])).toEqual([["old", 20_000_00, 0], ["new", 10_000_00, 0]]);
    expect(s.beyondMinor).toBe(3_000_00 + 4_000_00);
    expect(dividendDues(s)).toEqual([]);
  });

  it("بلا إعلانٍ كلُّه «بلا إعلان» ولا شيءَ قادم", () => {
    expect(dividendSummary([], [out("a", "2026-12-13", 5_00)])).toMatchObject({ paidMinor: 5_00, beyondMinor: 5_00, leftMinor: 0 });
  });
});

describe("حوالةٌ شخصيّة تشبه ما بقي من التوزيع", () => {
  const s = dividendSummary([plan()], [out("a", "2026-12-13", 15_000_00)]);
  it("الباقي كلُّه أو نصفُه فأكثر يُسأل عنه", () => {
    expect(looksLikeDividend(out("b", "2027-01-10", 85_000_00), s)).toBe(true);
    expect(looksLikeDividend(out("b", "2027-01-10", 42_500_00), s)).toBe(true);
  });
  it("والحوالاتُ المعتادة وما زاد عن الباقي وما سبق الإعلانَ لا", () => {
    expect(looksLikeDividend(out("b", "2027-01-10", 5_000_00), s)).toBe(false);
    expect(looksLikeDividend(out("b", "2027-01-10", 85_000_01), s)).toBe(false);
    expect(looksLikeDividend(out("b", "2026-12-12", 85_000_00), s)).toBe(false);
  });
  it("وتوزيعٌ خرج كلُّه لا يُسأل بعده", () => {
    const done = dividendSummary([plan({ amountMinor: 15_000_00 })], [out("a", "2026-12-13", 15_000_00)]);
    expect(looksLikeDividend(out("b", "2027-01-10", 15_000_00), done)).toBe(false);
  });
});
