import { describe, expect, it } from "vitest";
import { buildCashAnswer } from "./cash-answer";
import { buildCommitments } from "./commitments";
import { buildStream, isWeekend, weekdayDate } from "./design-stream";

const today = "2026-12-22";
const monthly = (id: string, amountMinor: number, startsOn: string) => ({ id, label: id, amountMinor, cadence: "MONTHLY" as const, startsOn, endsOn: null });
const answer = buildCashAnswer({
  commitments: buildCommitments({ today, fromMonth: "2026-12", months: 3, overdueRun: [], nextRun: [], recurring: [monthly("rent", 100_00, "2026-01-27"), monthly("net", 50_00, "2026-01-05")], vat: [], expiries: [] }),
  today, balanceMinor: 1_000_00, balanceAsOf: "2026-12-20", withVat: true, floorMinor: null,
});
const view = buildStream({
  answer, today, hrefFor: (c) => c.href ?? null,
  incoming: [
    { id: "a", day: "2026-12-20", label: "تسوية", amountMinor: 10_00 },
    { id: "b", day: "2026-12-20", label: "تسوية", amountMinor: 20_00 },
    { id: "old", day: "2026-11-01", label: "قديمة", amountMinor: 5_00 },
  ],
});

describe("خطّ الزمن", () => {
  it("الأرصدةُ كما جاءت من «النقد القادم» — لا يُحسب هنا رقم", () => {
    const dated = view.stops.filter((s) => s.items.length > 0);
    expect(dated.map((s) => s.afterMinor)).toEqual(answer.days.filter((d) => d.items.length > 0).map((d) => d.afterMinor));
    expect(view.balanceMinor).toBe(answer.balanceMinor);
    expect(view.endMinor).toBe(answer.horizonEnd.afterMinor);
  });
  it("المواضعُ بالأيّام من اليوم وتتقدّم", () => {
    expect(view.stops.find((s) => s.key === "2026-12-27")?.at).toBe(5);
    expect(view.stops.map((s) => s.at)).toEqual([...view.stops.map((s) => s.at)].sort((a, b) => a - b));
  });
  it("كلُّ داخلٍ حركةٌ بمبلغها، وما قبل النافذة لا يُرسم", () => {
    expect(view.past.map((p) => [p.id, p.at, p.slot, p.slots, p.amountMinor])).toEqual([["a", -2, 0, 2, 10_00], ["b", -2, 1, 2, 20_00]]);
  });
  it("يومُ اليوم على المحور باسمه", () => {
    expect(view.ticks.find((t) => t.at === 0)?.label).toBe("اليوم");
  });
});

describe("الأيّام", () => {
  it("اليومُ باسمه ورقمه وشهره", () => { expect(weekdayDate("2026-12-27")).toBe("الأحد 27 ديسمبر"); });
  it("الخميسُ والجمعة وحدهما", () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-26"].map(isWeekend)).toEqual([true, true, false]);
  });
});
