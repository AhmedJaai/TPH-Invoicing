import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/riyadh-time";
import type { Window } from "@/lib/growth/trend";
import type { MarketWeek } from "./pos-report";
import { compareWithMarket, isPaydayWeek, ramadanAhead, ramadanFrom, seasonAhead } from "./compare";
import { marketVerdict, sinceBestLine } from "./words";

const FIRST = "2026-10-25";
const week = (from: string, paidMinor: number, openDays = 7): Window => ({ from, to: addDays(from, 6), orders: 100, paidMinor, openDays });
const market = (from: string, values: readonly number[]): MarketWeek[] => values.map((v, i) => ({
  weekStart: addDays(from, i * 7), cafes: { minor: v * 1_000_000_00, transactions: 1_000 }, city: { minor: 1, transactions: 1 },
}));
const window = (from: string, paidMinor: number): Window => ({ from, to: addDays(from, 27), orders: 400, paidMinor, openDays: 28 });
function trend(paid: readonly number[], best = window("2026-07-19", 160_000_00)) {
  const weeks = paid.map((p, i) => week(addDays(FIRST, i * 7), p * 100));
  return { weeks, best, now: window(addDays(FIRST, 28), 0) };
}

describe("أنزلت المبيعات مع السوق أم وحدها؟", () => {
  it("السوقُ زاد والمقهى نزل: الفرقُ كلُّه وزيادةٌ من عنده، والقسمةُ بالهللة", () => {
    const m = compareWithMarket(trend([30_000, 30_000, 30_000, 30_000, 25_000, 25_000, 25_000, 25_000]), market(FIRST, [1900, 1900, 1800, 1800, 1950, 1950, 1850, 1850]));
    expect(m).toMatchObject({ from: "2026-11-22", to: "2026-12-19", cafeBp: -1667, marketBp: 270, blame: "CAFE", deltaMinor: -20_000_00, sinceBest: null });
    expect(m!.marketEffectMinor + m!.ownEffectMinor).toBe(m!.deltaMinor);
    expect(m!.ownEffectMinor).toBeLessThan(m!.deltaMinor);
    expect(marketVerdict(m!)).toContain("فالنقص من عند المقهى لا من السوق");
  });
  it("نزلا معاً بالقدر نفسه: من السوق", () => {
    const m = compareWithMarket(trend([30_000, 30_000, 30_000, 30_000, 24_000, 24_000, 24_000, 24_000]), market(FIRST, [2000, 2000, 2000, 2000, 1600, 1600, 1600, 1600]));
    expect(m).toMatchObject({ blame: "MARKET", ownEffectMinor: 0 });
  });
  it("المقهى نزل أكثر منه بكثير: الاثنان، وأحسنُ منه: يُقال", () => {
    expect(compareWithMarket(trend([30_000, 30_000, 30_000, 30_000, 20_000, 20_000, 20_000, 20_000]), market(FIRST, [2000, 2000, 2000, 2000, 1800, 1800, 1800, 1800]))?.blame).toBe("BOTH");
    expect(compareWithMarket(trend([30_000, 30_000, 30_000, 30_000, 33_000, 33_000, 33_000, 33_000]), market(FIRST, Array(8).fill(2000)))?.blame).toBe("AHEAD");
    expect(compareWithMarket(trend(Array(8).fill(30_000)), market(FIRST, Array(8).fill(2000)))?.blame).toBe("NONE");
  });
  it("أسبوعٌ لم يُنشر بعد لا يُخمَّن: المقارنةُ حتى آخر ما نُشر، وفجوةٌ وسطَها «غير معروف»", () => {
    const paid = [28_000, 30_000, 30_000, 30_000, 30_000, 25_000, 25_000, 25_000, 25_000, 1];
    expect(compareWithMarket(trend(paid), market(FIRST, Array(9).fill(2000)))).toMatchObject({ to: "2026-12-26", cafeBp: -1667 });
    expect(compareWithMarket(trend(paid), market(FIRST, Array(9).fill(2000)).filter((_, i) => i !== 6))).toBeNull();
    expect(compareWithMarket(trend(paid), [])).toBeNull();
  });
  it("ومقابل أفضل ما بلغه المقهى — بسوق ذلك الوقت نفسِه", () => {
    const m = compareWithMarket(trend([30_000, 30_000, 30_000, 30_000, 28_000, 28_000, 28_000, 28_000]),
      [...market("2026-07-19", [2000, 2000, 2000, 2000]), ...market(FIRST, Array(8).fill(2000))]);
    expect(m?.sinceBest).toMatchObject({ cafeBp: -3000, marketBp: 0 });
    expect(sinceBestLine(m!)).toBe("ومنذ أفضل أسابيع المقهى نزلت مبيعاته 30٪، والسوق بقي قريباً مما كان.");
  });
});

describe("ما ينتظر السوق", () => {
  it("الأسابيعُ القادمة كما كانت قبل ٥٢ أسبوعاً، والأحدُ يبقى أحداً", () => {
    const then = market(addDays("2026-12-27", -364 - 28), [1600, 1600, 1600, 1600, 1920, 1760, 1600, 1520]);
    const ahead = seasonAhead(then, "2026-12-23");
    expect(ahead.map((w) => [w.weekStart, w.bp, w.payday])).toEqual([["2026-12-27", 2000, true], ["2027-01-03", 1000, false], ["2027-01-10", 0, false], ["2027-01-17", -500, false]]);
    expect(seasonAhead(then.slice(1), "2026-12-23")).toEqual([]);
  });
  it("أسبوعُ الرواتب من السابع والعشرين إلى الثاني غالبُ أيّامه", () => {
    expect(["2026-06-28", "2026-11-22", "2026-11-29", "2026-12-06"].map(isPaydayWeek)).toEqual([true, false, true, false]);
  });
  it("رمضانُ بتقويم أمّ القرى، ويُقال قبله بعشرة أسابيع بما فعله الماضي", () => {
    expect(ramadanFrom("2026-01-01")).toBe("2026-02-18");
    expect(ramadanFrom("2026-12-23")).toBe("2027-02-08");
    /* أساسُه ١٨ يناير–١٤ فبراير، وأوّلُ أسبوعين كاملين ٢٢ فبراير و١ مارس */
    const last = market("2026-01-18", [1700, 1700, 1700, 1700, 1300, 1190, 1190]);
    expect(ramadanAhead(last, "2026-12-23")).toEqual({ startsOn: "2027-02-08", inDays: 47, bp: -3000 });
    expect(ramadanAhead(last, "2026-10-01")).toBeNull();
    expect(ramadanAhead(last.slice(0, 5), "2026-12-23")).toBeNull();
  });
});
