import { asc } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { marketWeeks } from "@/db/schema";
import type { PdfWord } from "@/lib/bank/parsers/pdf-text";
import { addDays } from "@/lib/riyadh-time";
import { withRollback } from "@/test/db";
import { MARKET_SOURCE_URL, newestPublished, syncMarketWeeks, type MarketSource } from "./market.service";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const said = (d: string) => `${d.slice(8)} ${MONTHS[Number(d.slice(5, 7)) - 1]},${d.slice(2, 4)}`;
const word = (page: number, text: string, x: number, y: number): PdfWord => ({ page, text, x, y });
const row = (page: number, label: string, y: number, values: string[]) => [word(page, label, 73, y), ...values.map((v, i) => word(page, v, 216 + i * 50, y + 4.8))];

/** تقريرٌ آخرُ أسابيعه يبدأ `last` — أربعةٌ كما ينشرها البنك المركزيّ. */
function report(last: string): PdfWord[] {
  const heads = [3, 2, 1, 0].map((i) => addDays(last, -7 * i)).map((s) => `${said(s)} - ${said(addDays(s, 6))}`);
  return [
    ...heads.map((h, i) => word(1, h, 219 + i * 102, 824)), ...heads.map((h, i) => word(3, h, 219 + i * 102, 824)),
    ...row(1, "Restaurants & Cafés", 503.6, ["62,670", "2,047,359", "64,943", "1,967,617", "62,444", "1,807,378", "59,367", "1,700,077", "-4.9", "-5.9"]),
    ...row(1, "Bakeries & Pastries", 479.8, ["6,932", "294,024"]),
    ...row(3, "Jeddah", 611, ["29,207", "2,119,948", "30,088", "2,040,588", "28,916", "1,840,555", "27,929", "1,755,781", "-3.4", "-4.6"]),
  ];
}

const TODAY = "2099-07-15";
const NEWEST = newestPublished(TODAY);
/** قائمةُ الموقع: تقريرٌ لكلّ أسبوع، الأحدثُ أوّلاً. */
function site(broken: number[] = []): MarketSource & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    list: async () => Array.from({ length: 90 }, (_, i) => `<a href="/en-US/x/POS_EN/r${i}.pdf">r</a>`).join(""),
    words: async (url) => {
      asked.push(url);
      const i = Number(/r(\d+)\.pdf$/.exec(url)![1]);
      return broken.includes(i) ? [] : report(addDays(NEWEST, -7 * i));
    },
  };
}
const starts = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0]) => (await tx.select({ s: marketWeeks.weekStart }).from(marketWeeks).orderBy(asc(marketWeeks.weekStart))).map((r) => r.s);

describe("إنفاقُ السوق من تقرير البنك المركزيّ", () => {
  it("الأحدثُ أوّلاً، وكلُّ تقريرٍ أربعةُ أسابيع، والباقي يُستدرك في المرّة التالية بلا إعادة ما قُرئ", () => withRollback(async (tx) => {
    const first = site();
    const a = await syncMarketWeeks({ today: TODAY, maxReports: 2, source: first, conn: tx });
    expect(a).toMatchObject({ added: 8, lastWeekEnd: addDays(NEWEST, 6), problems: [] });
    expect(await starts(tx)).toEqual([7, 6, 5, 4, 3, 2, 1, 0].map((i) => addDays(NEWEST, -7 * i)));
    const again = site();
    const b = await syncMarketWeeks({ today: TODAY, maxReports: 40, source: again, conn: tx });
    expect(b.stillMissing).toBe(0);
    expect(a.added + b.added).toBe(74 + 2);
    const quiet = site();
    expect(await syncMarketWeeks({ today: TODAY, source: quiet, conn: tx })).toMatchObject({ added: 0, stillMissing: 0 });
    expect(quiet.asked).toEqual([]);
  }));

  it("تقريرٌ لم يُفهم يُقال ولا يُكتب منه شيء، ولا يوقف ما بعده", () => withRollback(async (tx) => {
    const r = await syncMarketWeeks({ today: TODAY, maxReports: 3, source: site([0]), conn: tx });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("r0.pdf");
    expect(r.added).toBeGreaterThan(0);
  }));

  it("صفحةٌ تغيّر شكلُها عطلٌ يُقال لا «لا جديد»", () => withRollback(async (tx) => {
    const r = await syncMarketWeeks({ today: TODAY, source: { list: async () => "<p>صيانة</p>", words: async () => [] }, conn: tx });
    expect(r).toMatchObject({ added: 0, problems: ["قائمة التقارير لم تُقرأ"] });
    expect(MARKET_SOURCE_URL).toMatch(/^https:\/\//);
  }));
});
