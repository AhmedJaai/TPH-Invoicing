import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/riyadh-time";
import { DAYPARTS, WINDOW_DAYS, daypartOf, eachDay, weekdayOf, type Cell } from "./cube";
import { MIN_AFTER_DAYS, experimentProblem, inScope, measure, newHours, scopeWeeks, staying, type Scope } from "./experiment";
import { OPENING_DAYS, buildTrend, lastCompleteWeekEnd, mainSegments } from "./trend";
import { causeOf, headline, latestLine, moodOf, scopeLabel, whereOf } from "./words";

/** الأحد ٤ يناير ٢٠٢٦ — وكلُّ ما بعده أسابيعُ كاملة. */
const START = "2026-01-04";
const WEEKS = 24;
const LAST = addDays(START, WEEKS * 7 - 1);

/** تذبذبٌ ثابتُ البذرة (−٣…٣) — اختبارٌ يُعاد فيعطي الجوابَ نفسه. */
const wobble = (i: number) => ((i * 7919) % 7) - 3;

/** مقهى يفتح صباحاً ومساءً وليلاً؛ الخميس والجمعة ضعفُ غيرهما. `orders` يعدّل خانةً بعينها. */
function cafe(change: (c: { day: string; hour: number; orders: number }) => { orders: number; ticket?: number } = (c) => c): Cell[] {
  const out: Cell[] = [];
  eachDay(START, LAST).forEach((day, i) => {
    const peak = [4, 5].includes(weekdayOf(day)) ? 2 : 1;
    [9, 14, 18, 22, 0].forEach((hour, h) => {
      const base = { day, hour, orders: 20 * peak + wobble(i * 5 + h) };
      const { orders, ticket = 3_000 } = change(base);
      if (orders > 0) out.push({ day, hour, orders, paidMinor: orders * ticket });
    });
  });
  return out;
}
const lastFour = addDays(LAST, -(WINDOW_DAYS - 1));

describe("اتّجاه المبيعات", () => {
  it("مقهى ثابتٌ لا يُقال فيه نزولٌ ولا صعود", () => {
    const t = buildTrend(cafe(), LAST)!;
    expect(t.direction).toBe("STEADY");
    expect(t.slide).toBe(false);
    expect(moodOf(t)).toBe("calm");
    expect(causeOf(t)).toBeNull();
    expect(whereOf(t)).toBeNull();
  });

  it("نقصُ ليل الخميس والجمعة يُعرف موضعُه وسببُه، ومجموعُ المواضع هو الفرق هللةً بهللة", () => {
    const t = buildTrend(cafe((c) => ({ orders: c.day >= lastFour && c.hour === 22 && [4, 5].includes(weekdayOf(c.day)) ? 1 : c.orders })), LAST)!;
    expect(t.direction).toBe("FALLING");
    expect(moodOf(t)).toBe("bad");
    expect(t.segments.reduce((s, x) => s + x.deltaMinor, 0)).toBe(t.deltaMinor);
    expect(t.ordersEffectMinor + t.ticketEffectMinor).toBe(t.deltaMinor);
    expect(mainSegments(t)).toHaveLength(1);
    expect(mainSegments(t)[0]).toMatchObject({ peak: true, daypart: "NIGHT" });
    expect(causeOf(t)).toContain("عدد الطلبات");
    expect(headline(t)).toMatch(/^المبيعات تنزل \d+٪$/);
  });

  it("الطلباتُ نفسُها وكلُّ طلبٍ أصغر: السببُ حجمُ الطلب", () => {
    const t = buildTrend(cafe((c) => ({ orders: c.orders, ticket: c.day >= lastFour ? 2_400 : 3_000 })), LAST)!;
    expect(t.direction).toBe("FALLING");
    expect(causeOf(t)).toContain("حجم الطلب");
  });

  it("انكسارٌ في آخر أسبوعين لا يُخفيه متوسّطُ الأربعة، والتحسّنُ بعد نزولٍ يُقال، والثابتُ لا يُقال فيه شيء", () => {
    const lastTwo = addDays(LAST, -13);
    const broke = buildTrend(cafe((c) => ({ orders: c.day >= lastTwo ? Math.round(c.orders * 0.65) : c.orders })), LAST)!;
    expect(broke.latestBp).toBeLessThan(-3_000);
    expect(latestLine(broke)).toContain("النزول أشد في آخر أسبوعين");
    const back = buildTrend(cafe((c) => ({ orders: c.day >= lastTwo ? Math.round(c.orders * 0.85) : c.day >= lastFour ? Math.round(c.orders * 0.5) : c.orders })), LAST)!;
    expect(latestLine(back)).toContain("في آخر أسبوعين تحسنت");
    expect(latestLine(buildTrend(cafe(), LAST)!)).toBeNull();
    /* يومٌ مغلق في الأسابيع الستّة: لا حكم على أسبوعٍ ناقص */
    expect(buildTrend(cafe((c) => ({ orders: c.day === lastTwo ? 0 : c.orders })), LAST)!.latestBp).toBeNull();
  });

  it("الانزلاقُ البطيء يُقال وإن ثبت الشهرُ الأخير", () => {
    /* الأسابيع ١١–١٤ ضعفُ ما بعدها، وآخرُ شهرين ثابتان */
    const high = [addDays(START, 70), addDays(START, 97)];
    const t = buildTrend(cafe((c) => ({ orders: c.day >= high[0] && c.day <= high[1] ? c.orders * 2 : c.orders })), LAST)!;
    expect(t.direction).toBe("STEADY");
    expect(t.slide).toBe(true);
    expect(headline(t)).toContain("أفضل مستوى");
  });

  it("زحمةُ الافتتاح ليست «أفضل ما بلغه»", () => {
    const t = buildTrend(cafe((c) => ({ orders: c.day < addDays(START, 28) ? c.orders * 3 : c.orders })), LAST)!;
    expect(t.best.from >= addDays(START, OPENING_DAYS)).toBe(true);
    expect(t.slide).toBe(false);
  });

  it("دون ثمانية أسابيع: لا جواب، لا صفر", () => {
    expect(buildTrend(cafe().filter((c) => c.day >= addDays(LAST, -40)), LAST)).toBeNull();
    expect(buildTrend([], LAST)).toBeNull();
  });

  it("الأسبوعُ يكتمل بالسبت، ويومُ السبت الجاري ليس منه", () => {
    expect(weekdayOf(lastCompleteWeekEnd("2026-12-21"))).toBe(6);
    expect(lastCompleteWeekEnd("2026-12-21")).toBe("2026-12-19");
    expect(lastCompleteWeekEnd("2026-12-19")).toBe("2026-12-12");
    expect(lastCompleteWeekEnd("2026-12-20")).toBe("2026-12-19");
  });

  it("كلُّ ساعةٍ في وقتٍ واحد", () => {
    for (let h = 0; h < 24; h++) expect(DAYPARTS.filter((p) => h >= p.from && h < p.to).map((p) => p.id)).toEqual([daypartOf(h)]);
  });
});

const NIGHT: Scope = { weekdays: [], hourFrom: 22, hourTo: 0 };
const ALL: Scope = { weekdays: [], hourFrom: null, hourTo: null };

describe("أثر التجربة", () => {
  const began = addDays(LAST, -34);

  it("وقتٌ تضاعف بعدها: زادت، والزيادةُ قدرُ ما أُضيف", () => {
    const m = measure(cafe((c) => ({ orders: c.day >= began && c.hour === 22 ? c.orders * 2 : c.orders })), NIGHT, began, null, LAST);
    expect(m.verdict).toBe("UP");
    /* ليلُ الأسبوع ١٨٠ طلباً بثلاثين ريالاً — فالزيادةُ نحوُها */
    expect(Math.abs(m.effect!.weeklyMinor - 180 * 3_000)).toBeLessThan(180 * 3_000 * 0.05);
  });

  it("صعد المقهى كلُّه: لا يُنسب إلى التجربة ما صعد وحده", () => {
    const m = measure(cafe((c) => ({ orders: c.day >= began ? Math.round(c.orders * 1.5) : c.orders })), NIGHT, began, null, LAST);
    expect(m.effect!.restBp).toBeGreaterThan(4_000);
    expect(Math.abs(m.effect!.weeklyMinor)).toBeLessThan(180 * 3_000 * 0.05);
    expect(["NONE", "LIKELY_UP", "LIKELY_DOWN"]).toContain(m.verdict);
  });

  it("لم يتغيّر شيء: لا أثر", () => {
    expect(["NONE", "LIKELY_UP", "LIKELY_DOWN"]).toContain(measure(cafe(), NIGHT, began, null, LAST).verdict);
  });

  it("قبل أسبوعين «يُقاس الآن» ويُقال ما بقي؛ وما أُوقف قبلهما لا يُحكم عليه", () => {
    const young = addDays(LAST, -4);
    expect(measure(cafe(), NIGHT, young, null, LAST)).toMatchObject({ verdict: "RUNNING", daysLeft: MIN_AFTER_DAYS - 5 });
    expect(measure(cafe(), NIGHT, addDays(LAST, -20), addDays(LAST, -15), LAST).verdict).toBe("UNKNOWN");
    expect(measure(cafe(), NIGHT, addDays(LAST, 1), null, LAST).verdict).toBe("RUNNING");
  });

  it("تاريخٌ لا يكفي لمعرفة التذبذب: لا يُحكم", () => {
    const early = addDays(START, 35);
    expect(measure(cafe(), NIGHT, early, null, addDays(early, 20)).verdict).toBe("UNKNOWN");
  });

  it("على المقهى كلّه: لا باقيَ يُعزَل به", () => {
    expect(measure(cafe(), ALL, began, null, LAST).effect!.restBp).toBeNull();
  });

  it("ساعاتُ ما بعد منتصف الليل من يوم العمل نفسِه", () => {
    const late: Scope = { weekdays: [], hourFrom: 23, hourTo: 5 };
    expect([22, 23, 0, 4, 5].map((hour) => inScope({ day: START, hour }, late))).toEqual([false, true, true, true, false]);
  });

  it("الأثرُ يخفت: أوّلُ أسبوعين وآخرُهما", () => {
    const w = (paidMinor: number, after: boolean) => ({ paidMinor, after });
    expect(staying([w(100, false), w(100, false), w(500, true), w(300, true), w(150, true), w(150, true)])).toEqual({ firstMinor: 300, lastMinor: 50 });
    expect(staying([w(100, false), w(500, true)])).toBeNull();
    const weeks = scopeWeeks(cafe(), NIGHT, began, LAST);
    expect(weeks.filter((x) => !x.after)).toHaveLength(4);
    expect(weeks.filter((x) => x.after)).toHaveLength(5);
  });

  it("ساعةٌ جديدة تُلاحَظ بيومها، والمقهى الثابتُ لا يُلاحَظ فيه شيء", () => {
    const opened = addDays(LAST, -27);
    const cells = [...cafe(), ...eachDay(opened, LAST).filter((d) => ![4, 5].includes(weekdayOf(d))).map((day) => ({ day, hour: 2, orders: 4, paidMinor: 12_000 }))];
    const found = newHours(cells, [4, 5], LAST);
    expect(found).toHaveLength(1);
    expect(found[0].scope).toEqual({ weekdays: [0, 1, 2, 3, 6], hourFrom: 2, hourTo: 3 });
    expect(found[0].startedOn).toBe(opened);
    expect(newHours(cafe(), [4, 5], LAST)).toEqual([]);
  });
});

describe("ما يكتبه الإنسان", () => {
  const ok = { startedOn: "2026-12-01", endedOn: null, hourFrom: null, hourTo: null };
  it("يُردّ ما لا يُقاس بجملته", () => {
    expect(experimentProblem(ok, "2026-12-21")).toBeNull();
    expect(experimentProblem({ ...ok, startedOn: "2026-12-22" }, "2026-12-21")).toContain("البداية");
    expect(experimentProblem({ ...ok, endedOn: "2026-11-30" }, "2026-12-21")).toContain("قبل يوم البداية");
    expect(experimentProblem({ ...ok, hourFrom: 5 }, "2026-12-21")).toContain("معاً");
    expect(experimentProblem({ ...ok, hourFrom: 23, hourTo: 3 }, "2026-12-21")).toBeNull();
    expect(experimentProblem({ ...ok, hourFrom: 3, hourTo: 23 }, "2026-12-21")).toContain("بعد ساعة البداية");
  });
  it("الوقتُ يُقرأ جملةً", () => {
    expect(scopeLabel(ALL)).toBe("المقهى كله");
    expect(scopeLabel({ weekdays: [0, 1, 2, 3, 6], hourFrom: 1, hourTo: 3 })).toContain("كل الأيام إلا الخميس والجمعة");
    expect(scopeLabel({ weekdays: [5], hourFrom: null, hourTo: null })).toBe("الجمعة");
  });
});
