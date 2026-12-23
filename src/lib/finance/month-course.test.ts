import { describe, expect, it } from "vitest";
import { addDays, daysBetween } from "@/lib/riyadh-time";
import { buildMonthCourse, trialSpread, usualOf, whatIf, type CourseInput, type WhatIfBase } from "./month-course";
import { courseHeadline, courseMood, daysLeft, monthWarning, roughMinor } from "./course-words";

/** بيعٌ ثابتٌ لكلّ يومٍ من الأسبوع: الخميسُ والجمعة ٢٬٠٠٠ وغيرُهما ١٬٠٠٠. */
const steady = (from: string, to: string, factor = 1) => {
  const m = new Map<string, number>();
  for (let k = 0; k <= daysBetween(from, to); k++) {
    const d = addDays(from, k);
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    m.set(d, Math.round((w === 4 || w === 5 ? 2_000_00 : 1_000_00) * factor));
  }
  return m;
};
const sumMonth = (m: ReadonlyMap<string, number>, month: string) => [...m].filter(([d]) => d.startsWith(month)).reduce((s, [, v]) => s + v, 0);

const input = (over: Partial<CourseInput> = {}): CourseInput => {
  const daily = over.daily ?? steady("2026-08-01", "2026-11-15");
  const paid = sumMonth(daily, "2026-11");
  const net = Math.round((paid * 100) / 115);
  return {
    month: "2026-11", today: "2026-11-16", daily, netRevenueMinor: net, paidMinor: paid, paidNetMinor: net,
    variableMinor: Math.round(net * 0.3), usualVariableBp: 3_000, costs: [{ id: "rent", label: "الإيجار", amountMinor: 10_000_00, kind: "KNOWN" }], ownerMinor: 0, ...over,
  };
};

describe("مسارُ الشهر", () => {
  it("معتادُ اليوم متوسّطُ يومه من الأسبوع، ويومُ الإغلاق يُتخطّى لا يُحسب صفراً", () => {
    const d = steady("2026-10-01", "2026-11-15");
    expect(usualOf(d, "2026-11-19", "2026-11-15")).toBe(2_000_00);
    d.set("2026-11-12", 0);
    expect(usualOf(d, "2026-11-19", "2026-11-15")).toBe(2_000_00);
    expect(usualOf(new Map(), "2026-11-19", "2026-11-15")).toBeNull();
  });

  it("مصاريفُ الشهر كلِّه تُقابَل بمبيعات الشهر كلِّه لا بما مضى منه", () => {
    const c = buildMonthCourse(input())!;
    /* نوفمبر ٢٠٢٦: ثمانيةُ أيّام خميسٍ وجمعة واثنان وعشرون غيرها = ٣٨٬٠٠٠ */
    expect(c.salesLanding.expectedMinor).toBe(38_000_00);
    const kept = Math.round(((38_000_00 * 100) / 115) * 0.7);
    expect(Math.abs(c.landing.expectedMinor - (kept - 10_000_00))).toBeLessThan(5);
    /* وما يلزم بيعُه يُبقي مصاريفَه بالضبط */
    expect(Math.abs(Math.round(((c.needMonthMinor * 100) / 115) * 0.7) - 10_000_00)).toBeLessThan(5);
  });

  it("تاريخٌ ثابت لا خطأ فيه، فالمدى رقمٌ واحد — وبتاريخٍ قصير لا مدى", () => {
    const c = buildMonthCourse(input())!;
    expect(c.landing.lowMinor).toBe(c.landing.expectedMinor);
    expect(c.landing.highMinor).toBe(c.landing.expectedMinor);
    expect(trialSpread(steady("2026-11-01", "2026-11-15"), "2026-11-15", 10)).toBeNull();
    const short = buildMonthCourse(input({ daily: steady("2026-11-01", "2026-11-15") }))!;
    expect(short.landing.lowMinor).toBeNull();
  });

  it("يومُ التغطية لا يسبق ما تراكم، وتحويلاتُ المالك درجةٌ ثانية لا تُخلط بمصاريف المقهى", () => {
    const c = buildMonthCourse(input({ ownerMinor: 5_000_00 }))!;
    const i = c.days.findIndex((d) => d.day === c.covered!.day);
    expect(c.days[i].cumulativeMinor).toBeGreaterThanOrEqual(c.fixedMinor);
    expect(i === 0 || c.days[i - 1].cumulativeMinor < c.fixedMinor).toBe(true);
    expect(c.coveredWithOwner!.day > c.covered!.day).toBe(true);
    expect(c.landingAfterOwner.expectedMinor).toBe(c.landing.expectedMinor - 5_000_00);
    expect(c.fixedMinor).toBe(10_000_00);
  });

  it("نصيبُ الأيّام من المصاريف يُجمع إلى ما يلزم، والخميسُ يحمل أكثر من الأحد", () => {
    const c = buildMonthCourse(input())!;
    expect(Math.abs(c.days.reduce((s, d) => s + d.needMinor, 0) - c.needMonthMinor)).toBeLessThan(20);
    const at = (day: string) => c.days.find((d) => d.day === day)!.needMinor;
    expect(at("2026-11-05")).toBeGreaterThan(at("2026-11-08"));
  });

  it("شهرٌ انتهى: واقعُه لا تقديرُه", () => {
    const daily = steady("2026-08-01", "2026-12-05");
    const c = buildMonthCourse(input({ daily, today: "2026-12-05" }))!;
    expect(c.ended).toBe(true);
    expect(c.days.every((d) => d.paidMinor !== null && d.expectedMinor === null)).toBe(true);
    expect(c.salesLanding).toEqual({ expectedMinor: 38_000_00, lowMinor: 38_000_00, highMinor: 38_000_00 });
    expect(daysLeft(c)).toBe(0);
  });

  it("المجهولُ لا يُخترع: بلا مبيعاتٍ أو بلا ما يبقى لا جواب", () => {
    expect(buildMonthCourse(input({ paidMinor: 0, paidNetMinor: 0, netRevenueMinor: 0 }))).toBeNull();
    expect(buildMonthCourse(input({ usualVariableBp: 10_000 }))).toBeNull();
  });
});

describe("مزامنةٌ وقفت أيّاماً", () => {
  /* مبيعاتُ نوفمبر قُرئت حتى ٢٢ منه، ونحن في ٢ ديسمبر */
  const stopped = () => buildMonthCourse(input({ daily: steady("2026-08-01", "2026-11-22"), today: "2026-12-02" }))!;

  it("ما لم يُقرأ يُحسب بمعتاده ولا يُقال صفراً، والشهرُ لا يُحكم عليه", () => {
    const c = stopped();
    expect(c.ended).toBe(false);
    expect(c.unread).toEqual({ from: "2026-11-23", to: "2026-11-30", days: 8 });
    expect(c.days.filter((d) => d.unread).every((d) => d.paidMinor === null && (d.expectedMinor ?? 0) > 0)).toBe(true);
    expect(c.salesLanding.expectedMinor).toBe(38_000_00);
    expect(daysLeft(c)).toBe(0);
    expect(monthWarning(c)).toBeNull();
  });

  it("ولا يُقال «لم تغطِّ» عن شهرٍ ناقص القراءة", () => {
    const c = buildMonthCourse(input({
      daily: steady("2026-08-01", "2026-11-22"), today: "2026-12-02", costs: [{ id: "x", label: "x", amountMinor: 60_000_00, kind: "KNOWN" }],
    }))!;
    expect(courseHeadline(c)).toContain("أيام لم تُقرأ");
  });

  it("ويومُ إغلاقٍ بين يومين مقروءين صفرٌ صحيح، والشهرُ المقروءُ كلُّه ينتهي", () => {
    const daily = steady("2026-08-01", "2026-12-01");
    daily.delete("2026-11-10");
    const c = buildMonthCourse(input({ daily, today: "2026-12-02" }))!;
    expect(c.ended).toBe(true);
    expect(c.unread).toBeNull();
    expect(c.days[9]).toMatchObject({ day: "2026-11-10", paidMinor: 0, unread: false });
  });

  it("وفي وسط الشهر: ما لم يُقرأ ليس من «الباقي»", () => {
    const c = buildMonthCourse(input({ daily: steady("2026-08-01", "2026-11-12"), today: "2026-11-16" }))!;
    expect(c.unread?.days).toBe(3);
    expect(daysLeft(c)).toBe(14);
  });
});

describe("بكلماته", () => {
  it("المقدَّرُ لا يُكتب بهللاته", () => {
    expect(roughMinor(26_409_93)).toBe(26_400_00);
    expect(roughMinor(-123_45)).toBe(-120_00);
  });

  it("المزاجُ والعنوانُ من الأرقام نفسها", () => {
    const good = buildMonthCourse(input())!;
    expect(courseMood(good)).toBe("good");
    expect(courseHeadline(good)).toContain("مصاريف نوفمبر");
    const bad = buildMonthCourse(input({ costs: [{ id: "x", label: "x", amountMinor: 60_000_00, kind: "KNOWN" }] }))!;
    expect(courseMood(bad)).toBe("bad");
    expect(courseHeadline(bad)).toContain("لا تكفي");
  });

  it("الإنذارُ من اليوم الثامن ولخسارة المقهى وحدها لا لما سحبه المالك", () => {
    const heavy = [{ id: "x", label: "x", amountMinor: 60_000_00, kind: "KNOWN" as const }];
    const w = monthWarning(buildMonthCourse(input({ costs: heavy }))!)!;
    expect(w.kind).toBe("LOSS");
    expect(w.daysLeft).toBe(15);
    expect(w.restNeedPerDayMinor).toBeGreaterThan(w.needPerDayMinor);
    const early = steady("2026-08-01", "2026-11-04");
    expect(monthWarning(buildMonthCourse(input({ costs: heavy, daily: early, today: "2026-11-05" }))!)).toBeNull();
    expect(monthWarning(buildMonthCourse(input({ ownerMinor: 90_000_00 }))!)).toBeNull();
  });
});

describe("ماذا لو؟", () => {
  const b: WhatIfBase = { salesMinor: 115_000_00, netMinor: 100_000_00, keepBp: 7_000, fixedMinor: 40_000_00, ownerMinor: 10_000_00, days: 30, ticketMinor: 23_00 };
  const none = { ordersBp: 0, priceBp: 0, costBp: 0, monthlyMinor: 0 };

  it("بلا تغييرٍ لا فرق", () => {
    expect(whatIf(b, none)).toMatchObject({ profitMinor: 30_000_00, afterOwnerMinor: 20_000_00, deltaMinor: 0, ordersToRecover: null });
  });
  it("كلفةُ الكوب لا تعرف سعرَه: رفعُ السعر كلُّه ربح، وزيادةُ الطلب بعضُها كلفة", () => {
    expect(whatIf(b, { ...none, priceBp: 1_000 }).deltaMinor).toBe(10_000_00);
    expect(whatIf(b, { ...none, ordersBp: 1_000 }).deltaMinor).toBe(7_000_00);
    expect(whatIf(b, { ...none, costBp: 1_000 }).deltaMinor).toBe(-3_000_00);
  });
  it("موظّفٌ جديد يُترجَم إلى طلباتٍ كلَّ يوم", () => {
    const r = whatIf(b, { ...none, monthlyMinor: 4_200_00 });
    expect(r.deltaMinor).toBe(-4_200_00);
    /* يبقى من الطلب ١٤ ريالاً: ٣٠٠ طلبٍ في الشهر، عشرةٌ في اليوم */
    expect(r.ordersToRecover).toBe(10);
  });
});
