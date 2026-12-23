import { describe, expect, it } from "vitest";
import { dateDoubt, likelyYear, readingSuspicions, suspicionFactsOfRead, type SuspicionFacts } from "./suspicion";

const long = ["CIV-008456572", "CIV-008486532", "CIV-008758649", "CIV-008352558", "CIV-008232080"];
const base: SuspicionFacts = {
  invoiceNumber: "CIV-008987875", invoiceDate: "2026-11-24", supplierNumbers: long, arrivedOn: "2026-11-25",
  subtotalMinor: 26400, totalMinor: 30360, linesTotalMinor: 26400,
};
const doubts = (over: Partial<SuspicionFacts>) => readingSuspicions({ ...base, ...over });

describe("سنةٌ قُرئت خطأً", () => {
  it("اليومُ والشهرُ بالسنة التي توافق وصولها — وفي يناير السنةُ الماضية مكان الجديدة", () => {
    expect(likelyYear("2025-12-17", "2026-12-18")).toBe("2026-12-17");
    expect(likelyYear("2026-01-05", "2027-01-06")).toBe("2027-01-05");
    /* وصلت في يناير وهي من آخر ديسمبر، وقُرئت بالسنة الجديدة */
    expect(likelyYear("2027-12-30", "2027-01-02")).toBe("2026-12-30");
  });
  it("لا يُقترح ما لا يوافق وصولها بسنةٍ أخرى", () => {
    expect(likelyYear("2025-06-10", "2026-12-18")).toBeNull();
    expect(dateDoubt("2025-06-10", "2026-12-18")).toContain("راجع السنة واليوم والشهر");
  });
  it("تُسمّى السنةُ الأرجح، والتاريخُ المعقول لا يُسأل عنه", () => {
    expect(dateDoubt("2025-12-17", "2026-12-18")).toContain("الأرجح أنه 17 ديسمبر 2026");
    expect(dateDoubt("2026-11-20", "2026-12-18")).toBeNull();
    expect(dateDoubt("2026-12-30", "2027-01-02")).toBeNull();
  });
});

describe("readingSuspicions", () => {
  it("السليمةُ لا يُسأل عنها — ولو كانت بنودُها شاملةً الضريبة", () => {
    expect(doubts({})).toEqual([]);
    expect(doubts({ linesTotalMinor: 30360 })).toEqual([]);
  });

  it("رقمٌ ليس رقمَ فاتورة", () => {
    expect(doubts({ invoiceNumber: "SAR135", supplierNumbers: [] })).toHaveLength(1);
    expect(doubts({ invoiceNumber: "7052766941", ownIds: ["7052766941"] })).toHaveLength(1);
    expect(doubts({ invoiceNumber: "3" })[0]).toContain("أقصر");
    expect(doubts({ invoiceNumber: "008987875" })[0]).toContain("CIV");
  });

  it("مورّدٌ لا تُعرف صيغتُه بعدُ لا يُحكم عليه بها", () => {
    expect(doubts({ invoiceNumber: "3", supplierNumbers: ["1", "2"] })).toEqual([]);
  });

  it("تاريخٌ بعد وصولها أو أقدمُ منه بأشهر", () => {
    expect(doubts({ invoiceDate: "2026-12-30" })).toHaveLength(1);
    expect(doubts({ invoiceDate: "2025-11-24" })).toHaveLength(1);
  });

  it("بنودٌ لا توافق الفاتورة؛ وما يفسّره الخصمُ يوافقها", () => {
    expect(doubts({ linesTotalMinor: 4957 })).toHaveLength(1);
    expect(doubts({ linesTotalMinor: 29400, discountMinor: 3000 })).toEqual([]);
  });

  it("سطرٌ لم يستقم حسابُه يُسأل عنه باسمه وإن صحّ المجموع", () => {
    const line = (check: string, description = "غطا 12 اوز") => ({ lineTotal: "264.00", description, check });
    const facts = (l: ReturnType<typeof line>) => suspicionFactsOfRead({ subtotalAmount: "264.00", lines: [l] });
    expect(readingSuspicions({ ...base, ...facts(line("PRINTED")) })[0]).toContain("غطا 12 اوز");
    expect(readingSuspicions({ ...base, ...facts(line("PROVEN")) })).toEqual([]);
    expect(readingSuspicions({ ...base, ...facts(line("BALANCED")) })).toEqual([]);
  });
});
