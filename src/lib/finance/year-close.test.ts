import { describe, expect, it } from "vitest";
import { untilWords, yearEndNow, yearInClosing, yearSteps, yearTotals, type YearFacts, type YearMonth } from "./year-close";

const month = (m: string, over: Partial<YearMonth> = {}): YearMonth => ({
  month: m, closed: true, open: false, revenueMinor: 100_000_00, cogsMinor: 40_000_00, opexMinor: 35_000_00, ownerMinor: 10_000_00, profitMinor: 25_000_00, gap: null, ...over,
});
const facts = (over: Partial<YearFacts> = {}): YearFacts => ({
  year: 2026, ownCountDays: [], foodicsCountDays: [], tillCountedDays: [], bankLastDay: "2026-12-20",
  statements: [{ name: "مورّد أول", lastDay: "2026-12-23" }, { name: "مورّد ثانٍ", lastDay: "2026-12-31" }], openMonths: ["2026-11", "2026-12"], vatFiled: false, ...over,
});
const step = (f: YearFacts, today: string, id: string) => yearSteps(f, today).find((s) => s.id === id)!;

describe("مجموعُ السنة", () => {
  it("شهرٌ لا يُعرف إيرادُه يخرج كلُّه ويُسمّى، ولا يُجمع مصروفُه وحده خسارة", () => {
    const t = yearTotals([month("2026-06"), month("2026-05", { revenueMinor: null, profitMinor: null, opexMinor: 99_000_00 })]);
    expect(t).toMatchObject({ revenueMinor: 100_000_00, opexMinor: 35_000_00, profitMinor: 25_000_00, ownerMinor: 10_000_00, afterOwnerMinor: 15_000_00, unknown: ["2026-05"] });
  });
});

describe("متى يحين إقفالُ السنة", () => {
  it("من منتصف ديسمبر حتى آخر يناير", () => {
    expect(yearInClosing("2026-12-16")).toBeNull();
    expect(yearInClosing("2026-12-17")).toBe(2026);
    expect(yearInClosing("2027-01-31")).toBe(2026);
    expect(yearInClosing("2027-02-01")).toBeNull();
  });
});

describe("خطواتُ الإقفال", () => {
  it("الجردُ أسبوعيّ: يُطلب أقربُ سبتٍ إلى آخر السنة لا يومٌ في وسط الأسبوع", () => {
    /* ٣١ ديسمبر ٢٠٢٦ خميس ← السبت ٢ يناير · ٢٠٢٧ جمعة ← السبت ١ يناير · ٢٠٢٣ أحد ← السبت ٣٠ ديسمبر */
    expect(step(facts(), "2026-12-23", "count")).toMatchObject({ from: "2027-01-02", by: "2027-01-03", state: "LATER" });
    expect(step(facts({ year: 2027 }), "2027-12-23", "count").from).toBe("2028-01-01");
    expect(step(facts({ year: 2023 }), "2023-12-23", "count").from).toBe("2023-12-30");
    expect(step(facts({ ownCountDays: ["2026-12-26"] }), "2027-01-02", "count").state).toBe("NOW");
    expect(step(facts({ ownCountDays: ["2027-01-02"] }), "2027-01-03", "count")).toMatchObject({ state: "DONE", found: expect.stringContaining("2 يناير") });
  });

  it("ما حان وما فات وما تمّ", () => {
    expect(step(facts(), "2026-12-31", "foodics-count").state).toBe("NOW");
    expect(step(facts(), "2027-01-05", "foodics-count").state).toBe("LATE");
    expect(step(facts({ foodicsCountDays: ["2026-12-31"] }), "2027-01-05", "foodics-count").state).toBe("DONE");
    expect(step(facts({ tillCountedDays: ["2026-12-31"] }), "2027-01-01", "till").state).toBe("DONE");
  });

  it("كشفُ البنك حتى آخر ديسمبر وحده لا يكفي: مبيعاتُ الشبكة تصل بعده", () => {
    expect(step(facts({ bankLastDay: "2026-12-31" }), "2027-01-05", "bank").state).toBe("NOW");
    expect(step(facts({ bankLastDay: "2027-01-04" }), "2027-01-05", "bank").state).toBe("DONE");
  });

  it("المورّدون يُسمَّون، والأشهرُ تفتح أوّلَها، والإقرارُ بموعده", () => {
    expect(step(facts(), "2027-01-02", "statements").found).toBe("بقي: مورّد أول");
    expect(step(facts(), "2027-01-06", "months")).toMatchObject({ href: "/close?month=2026-11", found: "بقي: نوفمبر 2026، ديسمبر 2026" });
    expect(step(facts({ openMonths: [] }), "2027-01-06", "months").state).toBe("DONE");
    expect(step(facts(), "2027-01-06", "vat")).toMatchObject({ by: "2027-01-31", href: "/close/vat?period=2026-Q4", state: "NOW" });
  });
});

describe("ما يُقال في «يحتاج قرارك»", () => {
  const ids = (f: YearFacts, today: string) => yearEndNow(2026, yearSteps(f, today), today)?.steps.map((s) => s.id) ?? null;
  it("قبل الليلة بثلاثة أيامٍ يُنبَّه لمن يعدّ، وقبلها لا", () => {
    expect(ids(facts(), "2026-12-27")).toBeNull();
    expect(ids(facts(), "2026-12-28")).toEqual(["count", "foodics-count", "till"]);
  });
  it("بعدها ما حان وحده، وما فات موعدُ عدِّه لا يُلحّ عليه، وللبنك والإقرار تنبيهاهما", () => {
    expect(ids(facts(), "2026-12-31")).toEqual(["foodics-count", "till", "statements"]);
    expect(ids(facts(), "2027-01-06")).toEqual(["statements"]);
    expect(ids(facts({ statements: [] }), "2027-01-06")).toBeNull();
  });
});

describe("كم بقي", () => {
  it("بالجرّ بعد «بعد»", () => {
    expect(untilWords("2026-12-31", "2026-12-31")).toBe("الآن");
    expect(untilWords("2026-12-30", "2026-12-31")).toBe("غداً");
    expect(untilWords("2026-12-29", "2026-12-31")).toBe("بعد يومين");
    expect(untilWords("2026-12-23", "2026-12-31")).toMatch(/^بعد 8 /);
  });
});
