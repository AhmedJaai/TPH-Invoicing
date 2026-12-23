import { describe, expect, it } from "vitest";
import type { PdfWord } from "@/lib/bank/parsers/pdf-text";
import { parsePosReport, parseReportList } from "./pos-report";

const HEADS = ["22 Nov,26 - 28 Nov,26", "29 Nov,26 - 05 Dec,26", "06 Dec,26 - 12 Dec,26", "13 Dec,26 - 19 Dec,26"];
const word = (page: number, text: string, x: number, y: number): PdfWord => ({ page, text, x, y });
const row = (page: number, label: string, y: number, values: string[]) => [
  word(page, label, 73, y), ...values.map((v, i) => word(page, v, 216 + i * 50, y + 4.8)),
];
const CAFES = ["62,670", "2,047,359", "64,943", "1,967,617", "62,444", "1,807,378", "59,367", "1,700,077", "-4.9", "-5.9"];
const JEDDAH = ["29,207", "2,119,948", "30,088", "2,040,588", "28,916", "1,840,555", "27,929", "1,755,781", "-3.4", "-4.6"];

/** التقريرُ كما يُقرأ: اسمُ النشاط تحت أرقامه بخمس نقاط، والصفُّ التالي بعده بتسع عشرة. */
function report({ cafes = CAFES, jeddah = JEDDAH, heads = HEADS } = {}): PdfWord[] {
  return [
    ...heads.map((h, i) => word(1, h, 219 + i * 102, 824)), ...heads.map((h, i) => word(3, h, 219 + i * 102, 824)),
    ...row(1, "Restaurants & Cafés", 503.6, cafes), ...row(1, "Bakeries & Pastries", 479.8, ["6,932", "294,024"]),
    ...row(3, "Jeddah", 611, jeddah),
  ];
}

describe("تقريرُ نقاط البيع الأسبوعيّ", () => {
  it("أربعةُ أسابيع بأرقامها: آلافُ الريالات تصير هللات", () => {
    const r = parsePosReport(report());
    if (!r.ok) throw new Error(r.reason);
    expect(r.weeks.map((w) => w.weekStart)).toEqual(["2026-11-22", "2026-11-29", "2026-12-06", "2026-12-13"]);
    expect(r.weeks[3]).toEqual({
      weekStart: "2026-12-13",
      cafes: { minor: 1_700_077_000_00, transactions: 59_367_000 },
      city: { minor: 1_755_781_000_00, transactions: 27_929_000 },
    });
  });

  it("رقمٌ لا يوافق النسبةَ المطبوعة يُسقط الصفّ كلَّه — لا يُحفظ ظنّاً", () => {
    const wrong = [...CAFES]; wrong[7] = "1,770,077";
    expect(parsePosReport(report({ cafes: wrong }))).toEqual({ ok: false, reason: "صف المطاعم والمقاهي لم يُقرأ" });
  });

  it("وخانةٌ ناقصة أو أسبوعٌ لا يبدأ بأحدٍ أو لا يلي سابقه: لا يُقرأ", () => {
    expect(parsePosReport(report({ jeddah: JEDDAH.slice(1) })).ok).toBe(false);
    expect(parsePosReport(report({ heads: ["23 Nov,26 - 29 Nov,26", ...HEADS.slice(1)] })).ok).toBe(false);
    expect(parsePosReport(report({ heads: ["15 Nov,26 - 21 Nov,26", ...HEADS.slice(1)] })).ok).toBe(false);
    expect(parsePosReport([]).ok).toBe(false);
  });
});

describe("قائمةُ التقارير", () => {
  const page = "https://bank.example/en/pos.aspx";
  it("روابطُها بترتيبها ورابطُ الأقدم، ولا يُتبع ما خرج عن الموقع", () => {
    const html = `<a href="https://bank.example/en/POS_EN/a.pdf">a</a><a href="https://bank.example/en/POS_EN/a.pdf">a</a>
      <a href="https://evil.example/x/POS_EN/b.pdf">b</a><a href="/en/POS_EN/c.pdf">c</a>
      <a href="javascript:RefreshPageTo(event, &quot;/en/pos.aspx?Paged=TRUE&amp;PagedPrev=TRUE&amp;p_ID=1&quot;)">prev</a>
      <a href="javascript:RefreshPageTo(event, &quot;/en/pos.aspx?Paged=TRUE&amp;p_ID=342&amp;PageFirstRow=11&quot;)">next</a>`;
    expect(parseReportList(html, page)).toEqual({
      reports: ["https://bank.example/en/POS_EN/a.pdf", "https://bank.example/en/POS_EN/c.pdf"],
      olderUrl: "https://bank.example/en/pos.aspx?Paged=TRUE&p_ID=342&PageFirstRow=11",
    });
    expect(parseReportList("<p>صيانة</p>", page)).toEqual({ reports: [], olderUrl: null });
  });
});
