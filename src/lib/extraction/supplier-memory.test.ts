import { describe, expect, it } from "vitest";
import { buildSupplierMemory, matchesKnownShape, memoryPrompt, shapedCandidates, vatNumbersIn } from "./supplier-memory";

const item = (id: string, name: string, aliases: string[] = []) => ({ id, name, aliases });
const line = (invoiceId: string, itemId: string, description: string, day: string, unitMinor: number | null = 1000) => ({ invoiceId, itemId, description, unitMinor, day });
const known = (name: string) => ({ name, forms: [], unitPricesMinor: [], invoices: 1 });

describe("ما يُستحضَر من الدفتر", () => {
  it("أحدثُ الأرقام أوّلاً، بلا تكرار", () => {
    const m = buildSupplierMemory([{ number: "84990", day: "2026-10-01" }, { number: "85803", day: "2026-12-01" }, { number: " 85803 ", day: "2026-11-01" }], [], []);
    expect(m.invoiceNumbers).toEqual(["85803", "84990"]);
  });

  it("الصنفُ باسمه المعتمد، وصيغُه للمقارنة، والأكثرُ شراءً أوّلاً ولو اشتُري غيرُه مرّةً واحدة", () => {
    const m = buildSupplierMemory([], [item("k", "كريمة"), item("h", "حليب نادك 1 لتر", ["حليب نادك"])], [
      line("a", "h", "حليب نادك 1 لتر", "2026-10-01", 700), line("b", "h", "حليب نادل 1 لتر", "2026-12-01", 725), line("a", "k", "كريمة", "2026-10-01", null),
    ]);
    expect(m.catalog).toEqual([
      { name: "حليب نادك 1 لتر", forms: ["حليب نادل 1 لتر", "حليب نادك"], unitPricesMinor: [725, 700], invoices: 2 },
      { name: "كريمة", forms: [], unitPricesMinor: [], invoices: 1 },
    ]);
  });

  it("وصنفٌ بلا بندٍ في ورقةٍ أخرى لا يُستحضَر: لا يُستشهَد للورقة بقراءتها السابقة", () =>
    expect(buildSupplierMemory([], [item("x", "Post Mate محروق")], []).catalog).toEqual([]));
});

describe("ما يُقال للنموذج", () => {
  it("لا شيءَ لمن لا يُعرَف", () => expect(memoryPrompt({ invoiceNumbers: [], catalog: [] })).toBeNull());
  it("الهيئةُ لا الرقم، والأصنافُ مرقّمةٌ بلا سعر، والاسمُ من الورقة لا من القائمة", () => {
    const p = memoryPrompt({ invoiceNumbers: ["6", "5", "4", "3", "2", "1"], catalog: [{ ...known("كريمة"), unitPricesMinor: [3391] }, known("حليب")] })!;
    expect(p).toContain("6 · 5 · 4 · 3 · 2");
    expect(p).not.toContain("2 · 1");
    expect(p).toContain("ولا تنسخ رقماً من هذه القائمة");
    expect(p).toContain("1) كريمة\n2) حليب");
    expect(p).not.toContain("33.91");
    expect(p).toContain("كما طُبع في الورقة لا كما في القائمة");
    expect(p).toContain("من هذا المستند وحده");
  });
});

describe("هيئةُ الرقم", () => {
  const olive = { invoiceNumbers: ["INV-2026-00084", "INV-2026-00071", "INV-2026-00066"], catalog: [] };
  it("الحروفُ والأطوالُ كما هي، وكتابتُها لا تهمّ", () => {
    expect(matchesKnownShape("inv-2026-00091", olive)).toBe(true);
    /* الدفترُ يكتب «/» شرطةً كما في اسم الملفّ */
    expect(matchesKnownShape("INV/2026/00091", olive)).toBe(true);
    expect(matchesKnownShape("INV-2026-0091", olive)).toBe(false);
    expect(matchesKnownShape("S16392", olive)).toBe(false);
  });
  it("وبلا هيئةٍ غالبة لا يُحكم", () =>
    expect(matchesKnownShape("7", { invoiceNumbers: ["A-1", "2026/5", "9981"], catalog: [] })).toBe(true));
  it("والمرشّحُ من نصّ الورقة: لا تاريخَ ولا مبلغَ ولا رقمٌ سابق", () => {
    const mood = { invoiceNumbers: ["85803", "85411", "84990"], catalog: [] };
    expect(shapedCandidates("<td>85803</td> طلب :٨٦٠١٢ في 2026 بمبلغ 1540", mood)).toEqual(["86012"]);
  });
});

describe("الرقمُ الضريبيّ من نصّ الورقة", () => {
  it("رقمُ البائع لا رقمُنا، ولا جزءٌ من رقمٍ أطول، والعربيُّ يُقرأ", () =>
    expect(vatNumbersIn("<td>٣١١٣١٩٠٣٥٥٠٠٠٠٣</td> المشتري 310007971600003 · 93111111111000031", "310007971600003")).toEqual(["311319035500003"]));
  it("وبلا نصٍّ لا شيء", () => expect(vatNumbersIn(null, "310007971600003")).toEqual([]));
});
