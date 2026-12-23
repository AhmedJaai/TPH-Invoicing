import { describe, expect, it } from "vitest";
import { addMonths } from "./filing";
import { buildCashOutlook, dueThisWeek, withoutPayrollDuplicates, floorBreach, occursIn, parseStoredMinor, prepaidRenewals, nextOccurrence, nextDueFrom, scheduledDues, scheduledAhead, mergePrepaid, semiannualSuggestions, type OutlookInput, type RecurringInput } from "./cash-outlook";

const base: OutlookInput = {
  today: "2026-09-24",
  runMonth: "2026-08",
  overdueRun: [],
  heldMinor: 0,
  nextRun: [],
  recurring: [],
  balanceMinor: null,
  balanceAsOf: null,
};

const rent: RecurringInput = { id: "r1", label: "الإيجار", amountMinor: 1_500_000, cadence: "MONTHLY", startsOn: null, endsOn: null };

describe("occursIn — لا يخترع يوم ولا شهر", () => {
  it("الشهريّ كلّ شهر، ويومه مجهول بلا تاريخ بدء", () => {
    expect(occursIn(rent, "2026-10")).toEqual({ occurs: true, day: null });
  });

  it("يومه من تاريخ البدء إن كتب كاملاً", () => {
    expect(occursIn({ ...rent, startsOn: "2026-01-27" }, "2026-10")).toEqual({ occurs: true, day: 27 });
  });

  it("الربعيّ والسنويّ بلا تاريخ بدء لا يوضعان في شهر مخترع", () => {
    expect(occursIn({ ...rent, cadence: "QUARTERLY" }, "2026-10").occurs).toBe(false);
    expect(occursIn({ ...rent, cadence: "ANNUAL" }, "2026-10").occurs).toBe(false);
  });

  it("الربعيّ كلّ ثلاثة أشهر من شهر بدئه", () => {
    const q = { ...rent, cadence: "QUARTERLY" as const, startsOn: "2026-01-05" };
    expect(occursIn(q, "2026-10").occurs).toBe(true);
    expect(occursIn(q, "2026-11").occurs).toBe(false);
  });

  it("لا يقع قبل بدئه ولا بعد نهايته", () => {
    expect(occursIn({ ...rent, startsOn: "2026-11-01" }, "2026-10").occurs).toBe(false);
    expect(occursIn({ ...rent, endsOn: "2026-09" }, "2026-10").occurs).toBe(false);
  });
});

describe("buildCashOutlook", () => {
  it("بلا وقائع لا دلاء — لا أصفار تعرض كأنّها خروج", () => {
    const o = buildCashOutlook(base);
    expect(o.buckets).toEqual([]);
    expect(o.totalMinor).toBe(0);
  });

  it("المتأخّر أوّلاً، ثمّ بقيّة الشهر، ثمّ أوّل القادم، ثمّ خلاله", () => {
    const o = buildCashOutlook({
      ...base,
      overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 10_000 }],
      nextRun: [{ supplierId: "b", supplierName: "ب", amountMinor: 20_000 }],
      recurring: [rent, { ...rent, id: "r2", label: "الرواتب", startsOn: "2026-01-27" }],
    });
    expect(o.buckets.map((b) => b.id)).toEqual(["overdue", "rest", "next-run", "next-month"]);
    expect(o.totalMinor).toBe(10_000 + 20_000 + (1_500_000 * 2) * 2);
  });

  it("المصروف الذي فات يومه هذا الشهر لا يعدّ مرّةً ثانية", () => {
    const o = buildCashOutlook({ ...base, recurring: [{ ...rent, startsOn: "2026-01-10" }] });
    expect(o.buckets.find((b) => b.id === "rest")).toBeUndefined();
  });

  it("وما فات يومه بعد آخر كشف ولم يُسجَّل دفعه يُخصم متأخّراً — الرصيد لا يعرفه بعد (F5)", () => {
    const rent10 = { ...rent, startsOn: "2026-01-10" };
    const lagging = buildCashOutlook({ ...base, recurring: [rent10], balanceMinor: 5_000_000, balanceAsOf: "2026-09-05" });
    const late = lagging.buckets.find((b) => b.id === "overdue");
    expect(late?.lines.map((l) => l.id)).toEqual(["rec:r1:2026-09"]);
    expect(late?.lines[0].sub).toContain("بعد آخر كشف");
    expect(late?.afterMinor).toBe(5_000_000 - 1_500_000);
    /* الكشفُ بعد يومه: إن خرج ففي الرصيد — لا يُخصم ثانية */
    const fresh = buildCashOutlook({ ...base, recurring: [rent10], balanceMinor: 5_000_000, balanceAsOf: "2026-09-12" });
    expect(fresh.buckets.find((b) => b.id === "overdue")).toBeUndefined();
    /* ودُفع وسُجّل: لا يُخصم */
    const paid = buildCashOutlook({ ...base, recurring: [rent10], balanceMinor: 5_000_000, balanceAsOf: "2026-09-05", paidThisMonth: new Set(["r1"]) });
    expect(paid.buckets.find((b) => b.id === "overdue")).toBeUndefined();
  });

  it("المتكرّر الذي قيّد دفعه هذا الشهر لا يطرح من الرصيد ثانيةً — ويبقى في الشهر القادم", () => {
    const o = buildCashOutlook({ ...base, recurring: [rent], balanceMinor: 5_000_000, paidThisMonth: new Set(["r1"]) });
    expect(o.buckets.map((b) => b.id)).toEqual(["next-month"]);
    expect(o.totalMinor).toBe(1_500_000);
    const unpaid = buildCashOutlook({ ...base, recurring: [rent], balanceMinor: 5_000_000 });
    expect(unpaid.totalMinor).toBe(3_000_000);
  });

  it("وما خرج من «بقيّة الشهر» لأنّه دفع يسمّى بمبلغه في سطر الدلو", () => {
    const other = { ...rent, id: "r2", label: "اشتراك آخر" };
    const o = buildCashOutlook({ ...base, recurring: [rent, other], balanceMinor: 5_000_000, paidThisMonth: new Set(["r1"]) });
    const rest = o.buckets.find((b) => b.id === "rest");
    expect(rest?.lines.map((l) => l.label)).toEqual(["اشتراك آخر"]);
    expect(rest?.when).toContain(`وقد خرج منها ما سُجّل دفعه: ${rent.label}`);
  });

  it("الرصيد المجهول لا يرسم — لا «يبقى بعدها» عن غير علم", () => {
    const o = buildCashOutlook({ ...base, overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 5 }] });
    expect(o.buckets[0].afterMinor).toBeNull();
    expect(o.shortfallAt).toBeNull();
  });

  it("يعلن أوّل موضع يقصر فيه الرصيد المعروف", () => {
    const o = buildCashOutlook({
      ...base,
      balanceMinor: 15_000,
      balanceAsOf: "2026-08-31",
      overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 10_000 }],
      nextRun: [{ supplierId: "b", supplierName: "ب", amountMinor: 10_000 }],
    });
    expect(o.buckets.map((b) => b.afterMinor)).toEqual([5_000, -5_000]);
    expect(o.shortfallAt).toBe("next-run");
  });

  it("المبالغ هللات صحيحة — لا عائمة", () => {
    const o = buildCashOutlook({ ...base, overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 1_234_567 }] });
    expect(Number.isInteger(o.totalMinor)).toBe(true);
  });
});

describe("addMonths", () => {
  it("يعبر السنة", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
});

describe("dueThisWeek — ما يخرج في الأيّام السبعة القادمة", () => {
  const week = { today: "2026-09-26", overdueRun: [], recurring: [] };

  it("المتأخّر مستحقّ الآن ويأتي أوّلاً", () => {
    const w = dueThisWeek({
      ...week,
      overdueRun: [{ supplierId: "s1", supplierName: "أوراق الزيتون", amountMinor: 245_000 }],
      recurring: [{ ...rent, startsOn: "2026-01-28" }],
    });
    expect(w.lines.map((l) => [l.label, l.date])).toEqual([["أوراق الزيتون", null], ["الإيجار", "2026-09-28"]]);
    expect(w.totalMinor).toBe(245_000 + 1_500_000);
    expect(w.to).toBe("2026-10-02");
  });

  it("النافذة تعبر إلى الشهر التالي", () => {
    const w = dueThisWeek({ ...week, recurring: [{ ...rent, startsOn: "2026-01-01" }] });
    expect(w.lines.map((l) => l.date)).toEqual(["2026-10-01"]);
  });

  it("ما مضى يومه هذا الشهر لا يحسب — وما بعد النافذة لا يحسب", () => {
    expect(dueThisWeek({ ...week, recurring: [{ ...rent, startsOn: "2026-01-20" }] }).lines).toEqual([]);
    expect(dueThisWeek({ ...week, recurring: [{ ...rent, startsOn: "2026-01-15" }] }).lines).toEqual([]);
  });

  it("اليوم ٣١ في شهر من ثلاثين يقع في آخره", () => {
    const w = dueThisWeek({ ...week, recurring: [{ ...rent, startsOn: "2026-01-31" }] });
    expect(w.lines.map((l) => l.date)).toEqual(["2026-09-30"]);
  });

  it("ما لا يوم له يعدّ ولا يوضع في يوم مخترع", () => {
    const w = dueThisWeek({ ...week, recurring: [rent] });
    expect(w.lines).toEqual([]);
    expect(w.totalMinor).toBe(0);
    expect(w.undated).toBe(1);
  });

  it("ما دُفع هذا الشهر قبل يومه لا يُعدّ مستحقّاً", () => {
    const r = { ...rent, startsOn: "2026-01-28" };
    const w = dueThisWeek({ ...week, recurring: [r], paidThisMonth: new Set([r.id]) });
    expect(w.lines).toEqual([]);
    expect(w.totalMinor).toBe(0);
    /* ودفعُ سبتمبر لا يُسقط موعدَ أكتوبر الذي يقع في النافذة */
    const oct = dueThisWeek({ ...week, recurring: [{ ...rent, startsOn: "2026-01-01" }], paidThisMonth: new Set([rent.id]) });
    expect(oct.lines.map((l) => l.date)).toEqual(["2026-10-01"]);
  });

  it("الضريبة المتأخّرة مستحقّة الآن، وما يقع موعدُه في النافذة يومَه، وما بعدها لا", () => {
    const vat = (periodKey: string, deadline: string, amountMinor: number | null) => ({ periodKey, label: periodKey, deadline, amountMinor, accruing: false });
    const w = dueThisWeek({ ...week, vat: [vat("2026-Q2", "2026-07-31", 2_000_00), vat("x", "2026-09-30", 500_00), vat("2026-Q3", "2026-10-31", 9_000_00)] });
    expect(w.lines.map((l) => [l.kind, l.date, l.amountMinor])).toEqual([["VAT", null, 2_000_00], ["VAT", "2026-09-30", 500_00]]);
    expect(w.totalMinor).toBe(2_500_00);
    expect(w.vatUnknown).toBe(0);
  });

  it("الضريبة المستحقّة بمبلغٍ مجهول تُعدّ ولا تُحسب صفراً", () => {
    const w = dueThisWeek({ ...week, vat: [{ periodKey: "2026-Q2", label: "الربع الثاني", deadline: "2026-07-31", amountMinor: null, accruing: false }] });
    expect(w.lines).toEqual([]);
    expect(w.vatUnknown).toBe(1);
  });

  it("الدفعة الصفريّة لا تعرض سطراً", () => {
    const w = dueThisWeek({ ...week, overdueRun: [{ supplierId: "s1", supplierName: "س", amountMinor: 0 }] });
    expect(w.lines).toEqual([]);
  });
});

/* ── «ماذا لو أجّلتُ هذا؟» — تجربةٌ تنقل الخروجَ ولا تُسقطه ── */
import { LATER_BUCKET, whatIfDefer, type OutlookBucket } from "./cash-outlook";

describe("ماذا لو أجّلت هذا؟", () => {
  const line = (id: string, amountMinor: number) => ({ id, label: id, amountMinor, kind: "SUPPLIER" as const, href: "/payments" });
  const bucket = (id: string, lines: ReturnType<typeof line>[]): OutlookBucket => ({
    id, title: id, when: "", tone: "neutral", lines, totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0), afterMinor: null,
  });
  const base = [
    bucket("overdue", [line("run:a", 60_000), line("run:b", 30_000)]),
    bucket("rest", [line("rec:rent", 50_000)]),
    bucket("next-run", [line("next:a", 20_000)]),
  ];

  it("بلا تأجيل: أرقام الخادم كما هي، والعجز حيث يقع", () => {
    const w = whatIfDefer(base, 100_000, new Set());
    expect(w.buckets.map((b) => b.afterMinor)).toEqual([10_000, -40_000, -60_000]);
    expect(w.shortfallAt).toBe("rest");
    expect(w.deferredMinor).toBe(0);
    expect(w.lowestMinor).toBe(-60_000);
  });

  it("السطر المؤجّل ينتقل إلى المرحلة التالية بمبلغه", () => {
    const w = whatIfDefer(base, 100_000, new Set(["run:a"]));
    expect(w.buckets[0].totalMinor).toBe(30_000);
    expect(w.buckets[1].totalMinor).toBe(110_000);
    expect(w.buckets.map((b) => b.afterMinor)).toEqual([70_000, -40_000, -60_000]);
    expect(w.deferredMinor).toBe(60_000);
  });

  it("المجموع لا يتغيّر — التأجيل لا يسقط خروجاً", () => {
    const total = (bs: readonly OutlookBucket[]) => bs.reduce((s, b) => s + b.totalMinor, 0);
    const w = whatIfDefer(base, 100_000, new Set(["run:a", "rec:rent", "next:a"]));
    expect(total(w.buckets)).toBe(total(base));
  });

  it("ما أجّل من آخر مرحلة يذهب إلى «بعد ذلك» ولا يختفي", () => {
    const w = whatIfDefer(base, 100_000, new Set(["next:a"]));
    const later = w.buckets.at(-1);
    expect(later?.id).toBe(LATER_BUCKET);
    expect(later?.totalMinor).toBe(20_000);
    expect(w.buckets[2].totalMinor).toBe(0);
  });

  it("الرصيد المجهول يبقى مجهولاً — لا يحسب من صفر", () => {
    const w = whatIfDefer(base, null, new Set(["run:a"]));
    expect(w.buckets.every((b) => b.afterMinor === null)).toBe(true);
    expect(w.shortfallAt).toBeNull();
    expect(w.lowestMinor).toBeNull();
  });
});

describe("buildCashOutlook — ضريبة القيمة المضافة", () => {
  const q3 = { periodKey: "2026-Q3", label: "الربع الثالث 2026", deadline: "2026-10-31", amountMinor: 900_000, accruing: false };

  it("ضريبةُ النقد الذي لم يُدخَل تُسمّى في سطرها — فيُعرف لِمَ زاد المبلغُ على صفحة الإقرار", () => {
    const sub = (cashVatMinor?: number) => buildCashOutlook({ ...base, vat: [{ ...q3, cashVatMinor }] }).buckets.flatMap((b) => b.lines).find((l) => l.kind === "VAT")?.sub;
    expect(sub(1_038_00)).toContain("ضريبة نقد لم يُدخَل");
    expect(sub(0)).not.toContain("نقد");
    expect(sub()).not.toContain("نقد");
  });

  it("بلا ضريبة ممرّرة لا يتغيّر شيء", () => {
    const o = buildCashOutlook({ ...base, overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 10_000 }] });
    expect(o.totalMinor).toBe(10_000);
    expect(o.vatIncluded).toEqual([]);
  });

  it("موعدها الشهر القادم تقع «خلاله» وتطرح من الرصيد", () => {
    const o = buildCashOutlook({ ...base, balanceMinor: 1_000_000, vat: [q3] });
    const b = o.buckets.find((x) => x.id === "next-month");
    expect(b?.lines.map((l) => [l.kind, l.amountMinor])).toEqual([["VAT", 900_000]]);
    expect(b?.afterMinor).toBe(100_000);
    expect(o.vatIncluded.map((v) => v.periodKey)).toEqual(["2026-Q3"]);
    expect(b?.when).toContain("ضريبة");
  });

  it("موعدها هذا الشهر في بقيّته، وما فات موعده متأخّر الآن", () => {
    const now = buildCashOutlook({ ...base, today: "2026-10-12", runMonth: "2026-09", vat: [q3] });
    expect(now.buckets.map((b) => b.id)).toEqual(["rest"]);
    const late = buildCashOutlook({ ...base, today: "2026-11-03", runMonth: "2026-10", vat: [q3] });
    expect(late.buckets.map((b) => b.id)).toEqual(["overdue"]);
  });

  it("موعدها بعد الأفق «جنّب له» ولا تطرح من الرصيد", () => {
    const q4 = { ...q3, periodKey: "2026-Q4", deadline: "2027-01-31", accruing: true };
    const o = buildCashOutlook({ ...base, today: "2026-10-12", balanceMinor: 500_000, vat: [q4] });
    expect(o.buckets).toEqual([]);
    expect(o.totalMinor).toBe(0);
    expect(o.vatAhead.map((v) => v.periodKey)).toEqual(["2026-Q4"]);
  });

  it("المجهول لا يدخل رقماً ولا صفراً — يعلن", () => {
    const o = buildCashOutlook({ ...base, vat: [{ ...q3, amountMinor: null }] });
    expect(o.buckets).toEqual([]);
    expect(o.vatUnknown).toHaveLength(1);
    expect(o.vatIncluded).toEqual([]);
  });

  it("رصيد دائن أو صفر لا خروج فيه", () => {
    const o = buildCashOutlook({ ...base, vat: [{ ...q3, amountMinor: -40_000 }, { ...q3, periodKey: "z", amountMinor: 0 }] });
    expect(o.buckets).toEqual([]);
    expect(o.vatIncluded).toEqual([]);
    expect(o.vatAhead).toEqual([]);
  });
});

describe("floorBreach — حدّ الرصيد الأدنى", () => {
  const input: OutlookInput = {
    ...base,
    balanceMinor: 5_000_000,
    overdueRun: [{ supplierId: "a", supplierName: "أ", amountMinor: 1_000_000 }],
    nextRun: [{ supplierId: "b", supplierName: "ب", amountMinor: 2_500_000 }, { supplierId: "c", supplierName: "ج", amountMinor: 300_000 }],
  };

  it("أوّل مرحلة ينزل بعدها الرصيد تحت الحدّ، بما يسبّبه", () => {
    const o = buildCashOutlook(input);
    const b = floorBreach(o.buckets, 2_000_000);
    expect(b?.bucketId).toBe("next-run");
    expect(b?.afterMinor).toBe(1_200_000);
    expect(b?.shortMinor).toBe(800_000);
    expect(b?.causes.map((c) => c.label)).toEqual(["ب", "ج"]);
  });

  it("على الحدّ تماماً ليس كسراً", () => {
    const o = buildCashOutlook(input);
    expect(floorBreach(o.buckets, 1_200_000)).toBeNull();
    expect(floorBreach(o.buckets, 1_200_001)?.bucketId).toBe("next-run");
  });

  it("بلا حدّ مكتوب، أو برصيد مجهول، لا إنذار", () => {
    expect(floorBreach(buildCashOutlook(input).buckets, null)).toBeNull();
    expect(floorBreach(buildCashOutlook({ ...input, balanceMinor: null }).buckets, 2_000_000)).toBeNull();
  });
});

describe("parseStoredMinor — الحدّ المخزّن", () => {
  it("عدد صحيح موجب بالهللات، وما لا يفهم «لم يضبط» لا صفر", () => {
    expect(parseStoredMinor("2000000")).toBe(2_000_000);
    for (const v of [null, undefined, "", "0", "-5", "12.5", "abc", "99999999999"]) expect(parseStoredMinor(v)).toBeNull();
  });
});

describe("الرواتب في الإسقاط", () => {
  const base = { today: "2026-10-25", runMonth: "2026-09", overdueRun: [], heldMinor: 0, nextRun: [], recurring: [], balanceMinor: 100_000_00, balanceAsOf: "2026-10-22" };

  it("الماضي متأخّر، والجاري في بقيّة الشهر، والقادم خلاله — بسطرٍ واحدٍ لكلّ شهر", () => {
    const o = buildCashOutlook({ ...base, payroll: [
      { month: "2026-09", amountMinor: 7_094_00, people: 9, unknownPeople: 0, undistributedMinor: 12_040_00 },
      { month: "2026-10", amountMinor: 24_134_00, people: 10, unknownPeople: 0 },
      { month: "2026-11", amountMinor: 24_634_00, people: 10, unknownPeople: 1 },
    ] });
    const where = (id: string) => o.buckets.find((b) => b.lines.some((l) => l.id === id))?.id;
    expect(where("pay:2026-09")).toBe("overdue");
    expect(where("pay:2026-10")).toBe("rest");
    expect(where("pay:2026-11")).toBe("next-month");
    expect(o.totalMinor).toBe(7_094_00 + 24_134_00 + 24_634_00);
    const sept = o.buckets.flatMap((b) => b.lines).find((l) => l.id === "pay:2026-09");
    expect(sept?.sub).toMatch(/بعد خصم 12,040.00 حُوّلت ولم توزَّع/);
    expect(o.buckets.flatMap((b) => b.lines).find((l) => l.id === "pay:2026-11")?.sub).toMatch(/بلا راتب مكتوب/);
  });

  it("ما لم يبقَ منه شيء لا يدخل", () => {
    const o = buildCashOutlook({ ...base, payroll: [{ month: "2026-10", amountMinor: 0, people: 0, unknownPeople: 0 }] });
    expect(o.buckets).toHaveLength(0);
  });

  it("هذا الأسبوع: الماضي مستحقٌّ الآن، والجاري يومَ الصرف ٢٧", () => {
    const w = dueThisWeek({ today: "2026-10-22", overdueRun: [], recurring: [], payroll: [
      { month: "2026-09", amountMinor: 100_00, people: 1, unknownPeople: 0 },
      { month: "2026-10", amountMinor: 200_00, people: 2, unknownPeople: 0 },
    ] });
    expect(w.lines.map((l) => [l.id, l.date])).toEqual([["pay:2026-09", null], ["pay:2026-10", "2026-10-27"]]);
    expect(w.totalMinor).toBe(300_00);
  });

  it("ويومُ الصرف بعد الأسبوع لا يدخله", () => {
    const w = dueThisWeek({ today: "2026-10-05", overdueRun: [], recurring: [], payroll: [{ month: "2026-10", amountMinor: 200_00, people: 2, unknownPeople: 0 }] });
    expect(w.lines).toHaveLength(0);
  });
});

describe("الرواتب لا تُطرح مرّتين", () => {
  const rec = (id: string, category: string): RecurringInput => ({ id, label: id, amountMinor: 100, cadence: "MONTHLY", startsOn: null, endsOn: null, category });
  it("متكرّرٌ بباب «راتب» يُترك حين يحمل المسيّرُ الرواتب، ويبقى غيرُه", () => {
    const out = withoutPayrollDuplicates([rec("rent", "RENT"), rec("sal", "SALARY")], [{ month: "2026-10", amountMinor: 1, people: 1, unknownPeople: 0 }]);
    expect(out.map((r) => r.id)).toEqual(["rent"]);
  });
  it("وبلا مسيّر يبقى «الراتب» المتكرّر", () => {
    expect(withoutPayrollDuplicates([rec("sal", "SALARY")], []).map((r) => r.id)).toEqual(["sal"]);
  });
});

describe("الدفعةُ المقدَّمة التالية", () => {
  it("إيجارُ ستّة أشهر حتى يناير ← التالية في فبراير بمبلغها، والملغاةُ والمنتهيةُ لا تُذكر", () => {
    const r = prepaidRenewals([
      { kind: "SPREAD", category: "RENT", label: "إيجار — دفعة أغسطس", amountMinor: 47_500_00, fromMonth: "2026-08", toMonth: "2027-01" },
      { kind: "SPREAD", category: "RENT", label: "إيجار — دفعة فبراير", amountMinor: 47_500_00, fromMonth: "2026-02", toMonth: "2026-07" },
      { kind: "OFF_BOOK", category: "RENT", label: "حصّة", amountMinor: 9_715_00, fromMonth: "2026-05", toMonth: "2026-05" },
    ], "2026-10");
    expect(r).toEqual([{ label: "إيجار — دفعة أغسطس", category: "RENT", coveredThrough: "2027-01", dueMonth: "2027-02", estimateMinor: 47_500_00 }]);
  });

  it("ديسمبر يعبر إلى يناير السنة التالية", () => {
    expect(prepaidRenewals([{ kind: "SPREAD", category: "RENT", label: "x", amountMinor: 100, fromMonth: "2026-07", toMonth: "2026-12" }], "2026-10")[0].dueMonth).toBe("2027-01");
  });
});

/* الإيجار: ٤٧٬٥٠٠ كلَّ ستّة أشهر، آخرُ دفعةٍ ١٠ أغسطس ٢٠٢٦ (أحمد، ١ نوفمبر ٢٠٢٦) */
const semiRent: RecurringInput = { id: "rent", label: "الإيجار", amountMinor: 47_500_00, cadence: "SEMIANNUAL", startsOn: "2026-08-10", endsOn: null, category: "RENT" };

describe("النصفُ سنويّ — الإيجار", () => {
  it("يقع في شهر بدئه وبعد ستّة أشهر وكذلك، ولا يقع بينهما", () => {
    const months = ["2026-08", "2026-09", "2026-11", "2027-01", "2027-02", "2027-03", "2027-08"];
    expect(months.map((m) => occursIn(semiRent, m).occurs)).toEqual([true, false, false, false, true, false, true]);
    expect(occursIn(semiRent, "2027-02").day).toBe(10);
  });

  it("لا يقع قبل شهر بدئه ولا بعد انتهاء مدّته، وبلا تاريخٍ لا يُخترع له شهر", () => {
    expect(occursIn(semiRent, "2026-02").occurs).toBe(false);
    expect(occursIn({ ...semiRent, endsOn: "2027-01-31" }, "2027-02").occurs).toBe(false);
    expect(occursIn({ ...semiRent, startsOn: null }, "2026-08").occurs).toBe(false);
  });

  it("الموعدُ التالي: فبراير ٢٠٢٧ بيومه، ويُقصّ اليوم ٣١ في شهرٍ قصير", () => {
    expect(nextOccurrence(semiRent, "2026-11")).toEqual({ month: "2027-02", day: "2027-02-10" });
    expect(nextOccurrence({ ...semiRent, startsOn: "2026-08-31" }, "2026-11")).toEqual({ month: "2027-02", day: "2027-02-28" });
    expect(nextOccurrence({ ...semiRent, startsOn: null }, "2026-11")).toBeNull();
  });

  it("خارجَ أفق الجدول يُقال «خصّص له» بمبلغه المسجَّل — وداخلَه يراه الجدولُ بيومه فلا يتكرّر", () => {
    /* نوفمبر: الأفقُ نوفمبر وديسمبر، وفبراير وراءه */
    expect(scheduledAhead([semiRent], "2026-11")).toEqual([
      { label: "الإيجار", category: "RENT", coveredThrough: "2027-01", dueMonth: "2027-02", estimateMinor: 47_500_00, dueDay: "2027-02-10", scheduled: true },
    ]);
    /* يناير: الأفقُ يناير وفبراير — الجدولُ يراه */
    expect(scheduledAhead([semiRent], "2027-01")).toEqual([]);
    /* الشهريُّ لا يدخل هنا أبداً */
    expect(scheduledAhead([{ ...semiRent, cadence: "MONTHLY" }], "2026-11")).toEqual([]);
  });

  it("المجدولُ يحلّ محلّ ما اشتُقّ للباب نفسه من التوزيع — فلا يظهر الإيجارُ مرّتين", () => {
    const derived = prepaidRenewals([{ kind: "SPREAD", category: "RENT", label: "إيجار — دفعةُ أغسطس", amountMinor: 47_500_00, fromMonth: "2026-08", toMonth: "2027-01" }], "2026-11");
    expect(derived).toHaveLength(1);
    const merged = mergePrepaid(derived, scheduledAhead([semiRent], "2026-11"));
    expect(merged).toHaveLength(1);
    expect(merged[0].scheduled).toBe(true);
    /* وبابٌ آخر مشتقٌّ يبقى */
    const other = { label: "ترخيص", category: "GOVERNMENT", coveredThrough: "2027-03", dueMonth: "2027-04", estimateMinor: 1_000_00 };
    expect(mergePrepaid([...derived, other], scheduledAhead([semiRent], "2026-11")).map((p) => p.category)).toEqual(["RENT", "GOVERNMENT"]);
  });

  it("للمالية يُعرض أقربُ استحقاقٍ من اليوم ولو كان داخل الأفق — واليومُ نفسُه يُحسب، وما فات فالذي بعده", () => {
    expect(scheduledDues([semiRent], "2026-11-01")).toMatchObject([{ dueMonth: "2027-02", dueDay: "2027-02-10", estimateMinor: 47_500_00 }]);
    expect(scheduledDues([semiRent], "2027-02-10")[0].dueDay).toBe("2027-02-10");
    expect(scheduledDues([semiRent], "2027-02-11")[0].dueDay).toBe("2027-08-10");
    expect(nextDueFrom({ ...semiRent, endsOn: "2027-03-31" }, "2027-02-11")).toBeNull();
  });

  it("ما سُجّل لا يظهر مجدولاً إن لم يكن له بابٌ، ولا بمبلغٍ صفر", () => {
    expect(scheduledAhead([{ ...semiRent, category: undefined }], "2026-11")).toEqual([]);
    expect(scheduledAhead([{ ...semiRent, amountMinor: 0 }], "2026-11")).toEqual([]);
  });
});

describe("semiannualSuggestions — يقترح الإيجار من آخر دفعة", () => {
  const spread = { kind: "SPREAD", category: "RENT", label: "إيجار — دفعةُ أغسطس لستّة أشهر", amountMinor: 47_500_00, fromMonth: "2026-08", toMonth: "2027-01", bankTransactionId: "tx1" };
  const run = (over: Partial<Parameters<typeof semiannualSuggestions>[0]> = {}) => semiannualSuggestions({
    declarations: [spread], txDay: new Map([["tx1", "2026-08-10"]]), registeredCategories: new Set(), categoryLabel: () => "إيجار", today: "2026-11-01", ...over,
  });

  it("آخرُ دفعة ٤٧٬٥٠٠ في ١٠ أغسطس ← التالية ١٠ فبراير ٢٠٢٧", () => {
    expect(run()).toEqual([{ category: "RENT", label: "إيجار", amountMinor: 47_500_00, cadence: "SEMIANNUAL", startsOn: "2026-08-10", nextDue: "2027-02-10" }]);
  });

  it("يومُ الاستحقاق نفسُه اليومَ يُحسب اليوم لا بعد ستّة أشهر", () => {
    expect(run({ today: "2027-02-10" })[0].nextDue).toBe("2027-02-10");
    expect(run({ today: "2027-02-11" })[0].nextDue).toBe("2027-08-10");
  });

  it("لا يُقترح لباب له متكرّرٌ فاعل، ولا لما مدّته غيرُ ستّة أشهر، ولا ما لا يُعرف يومُ دفعه", () => {
    expect(run({ registeredCategories: new Set(["RENT"]) })).toEqual([]);
    expect(run({ declarations: [{ ...spread, toMonth: "2026-12" }] })).toEqual([]);
    expect(run({ declarations: [{ ...spread, bankTransactionId: null }] })).toEqual([]);
    expect(run({ txDay: new Map() })).toEqual([]);
    expect(run({ declarations: [{ ...spread, kind: "OFF_BOOK" }] })).toEqual([]);
  });

  it("الرواتبُ لا تُقترح هنا — يحملها المسيّر", () => {
    expect(run({ declarations: [{ ...spread, category: "SALARY" }] })).toEqual([]);
  });

  it("الأحدثُ لكلّ باب: دفعةُ أغسطس تحلّ محلّ دفعة فبراير", () => {
    const feb = { ...spread, fromMonth: "2026-02", toMonth: "2026-07", bankTransactionId: "tx0" };
    const out = run({ declarations: [feb, spread], txDay: new Map([["tx0", "2026-02-10"], ["tx1", "2026-08-10"]]) });
    expect(out).toHaveLength(1);
    expect(out[0].startsOn).toBe("2026-08-10");
  });
});


describe("الدفعةُ الموزّعة بالأيّام", () => {
  it("تاليةُ إيجار ١٠ أغسطس – ٩ فبراير تُستحقّ ١٠ فبراير، ويُقترح تسجيلُه نصف سنويّ", async () => {
    const { prepaidRenewals, semiannualSuggestions } = await import("./cash-outlook");
    const d = { kind: "SPREAD", category: "RENT", label: "إيجار", amountMinor: 4_750_000, fromMonth: "2026-08", toMonth: "2027-02", fromDay: "2026-08-10", toDay: "2027-02-09", bankTransactionId: "tx1" };
    const [r] = prepaidRenewals([d], "2026-11");
    expect(r.dueMonth).toBe("2027-02");
    expect(r.dueDay).toBe("2027-02-10");
    const s = semiannualSuggestions({ declarations: [d], txDay: new Map([["tx1", "2026-08-10"]]), registeredCategories: new Set(), categoryLabel: () => "إيجار", today: "2026-11-25" });
    expect(s).toHaveLength(1);
  });
});

describe("توزيعٌ قال المالكُ إنّه حوّله ولم يصل كشفُه", () => {
  const sent = [{ id: "d1", amountMinor: 85_000_00, dueOn: "2026-09-20", sentOn: "2026-09-22" }];
  it("يُطرح من الرصيد بيوم تحويله، ولا يُعدّ متأخّراً ولو فات موعدُه", () => {
    const o = buildCashOutlook({ ...base, balanceMinor: 300_000_00, balanceAsOf: "2026-09-20", dividends: sent });
    expect(o.buckets.map((b) => [b.id, b.totalMinor, b.afterMinor])).toEqual([["rest", 85_000_00, 215_000_00]]);
    expect(o.buckets[0].lines[0].sub).toContain("حوّلته في");
  });
  it("وفي الأسبوع يُحسب بلا يوم، وما بلا موعدٍ يُقال بمبلغه ولا يُحسب", () => {
    const w = dueThisWeek({ ...base, dividends: sent });
    expect(w).toMatchObject({ totalMinor: 85_000_00, dividendUndatedMinor: 0, undated: 0 });
    expect(w.lines[0].date).toBeNull();
    expect(dueThisWeek({ ...base, dividends: [{ ...sent[0], dueOn: null, sentOn: null }] })).toMatchObject({ totalMinor: 0, dividendUndatedMinor: 85_000_00, undated: 0 });
  });
});
