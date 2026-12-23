import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/riyadh-time";
import { WINDOW_DAYS, eachDay, weekdayOf, type Cell } from "./cube";
import { buildTrend } from "./trend";
import { waitSentence, waitView, type DatedSample } from "./wait";

const START = "2026-01-04";
const LAST = addDays(START, 24 * 7 - 1);
const lastFour = addDays(LAST, -(WINDOW_DAYS - 1));
const before = addDays(lastFour, -WINDOW_DAYS);

/** ليلُ الخميس والجمعة نقص في آخر أربعة أسابيع. */
const cells: Cell[] = eachDay(START, LAST).flatMap((day, i) => [9, 22].map((hour, h) => {
  const peak = [4, 5].includes(weekdayOf(day));
  const orders = (peak ? 40 : 20) - (peak && hour === 22 && day >= lastFour ? 25 : 0) + (((i * 2 + h) * 7919) % 5) - 2;
  return { day, hour, orders, paidMinor: orders * 3_000 };
}));
const trend = buildTrend(cells, LAST)!;

/** عشرون طلباً في كلّ ساعةٍ من كلّ يوم، بزمنٍ يحدّده `sec`. */
const samples = (from: string, sec: (hour: number) => number): DatedSample[] =>
  eachDay(from, addDays(from, WINDOW_DAYS - 1)).flatMap((day, d) => [9, 22].flatMap((hour) =>
    Array.from({ length: 20 }, (_, i) => ({ day, hour, seconds: sec(hour), doneAt: d * 86_400 + hour * 3_600 + i * 100 }))));

describe("هل البطءُ في الأوقات التي نقصت؟", () => {
  it("الصباحُ أبطأ والليلُ نقص: لا يُقال إنّ البطء أنقصها، ويُقال أين زاد", () => {
    const w = waitView(trend, samples(lastFour, (h) => (h === 9 ? 900 : 300)), samples(before, (h) => (h === 9 ? 500 : 300)));
    expect(w.inMain).toMatchObject({ nowSec: 300, beforeSec: 300, bp: 0 });
    expect(w.worst?.label).toBe("الصباح");
    expect(waitSentence(trend, w)).toContain("لم يزد");
  });
  it("والليلُ أبطأ وقد نقص: ابدأ به", () => {
    const w = waitView(trend, samples(lastFour, (h) => (h === 22 ? 600 : 300)), samples(before, () => 300));
    expect(waitSentence(trend, w)).toContain("ابدأ به");
  });
  it("وثوانٍ زادت لا يُقال معها «لم يزد»", () => {
    const w = waitView(trend, samples(lastFour, (h) => (h === 22 ? 305 : 300)), samples(before, () => 300));
    expect(waitSentence(trend, w)).toContain("بقي كما هو تقريباً");
  });
  it("وبلا أوقاتٍ مقروءة لا يُقال شيء", () => {
    const w = waitView(trend, [], samples(before, () => 300));
    expect(w).toEqual({ inMain: null, worst: null });
    expect(waitSentence(trend, w)).toBeNull();
  });
});
