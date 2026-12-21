import { describe, expect, it } from "vitest";
import { buildSupplierMemory, matchesKnownShape, memoryPrompt, shapedCandidates, vatNumbersIn } from "./supplier-memory";

const line = (invoiceId: string, description: string, day: string, normalized = description) => ({ invoiceId, description, normalized, day });

describe("ما يُستحضَر من الدفتر", () => {
  it("أحدثُ الأرقام أوّلاً، بلا تكرار", () => {
    const m = buildSupplierMemory([{ number: "84990", day: "2026-10-01" }, { number: "85803", day: "2026-12-01" }, { number: " 85803 ", day: "2026-11-01" }], []);
    expect(m.invoiceNumbers).toEqual(["85803", "84990"]);
  });

  it("الاسمُ من فاتورتين فأكثر — وما قُرئ مرّةً قد يكون خطأً فلا يُعلَّم للقراءة القادمة", () => {
    const m = buildSupplierMemory([], [
      line("a", "فلتر مخروطي", "2026-10-01"), line("b", "فلتر مخروطي", "2026-11-01"),
      line("a", "Post Mate محروق", "2026-10-01"), line("a", "Post Mate محروق", "2026-10-01"),
    ]);
    expect(m.items).toEqual(["فلتر مخروطي"]);
  });

  it("صيغتان لصنفٍ واحد تُجمعان بأحدثهما، والأكثرُ شراءً أوّلاً", () => {
    const m = buildSupplierMemory([], [
      line("a", "حليب نادك", "2026-10-01", "حليب"), line("b", "حليب نادك طازج 1 لتر", "2026-12-01", "حليب"), line("c", "حليب", "2026-11-01", "حليب"),
      line("a", "كريمة", "2026-10-01"), line("b", "كريمة", "2026-12-01"),
    ]);
    expect(m.items).toEqual(["حليب نادك طازج 1 لتر", "كريمة"]);
  });
});

describe("ما يُقال للنموذج", () => {
  it("لا شيءَ لمن لا يُعرَف", () => expect(memoryPrompt({ invoiceNumbers: [], items: [], known: [] })).toBeNull());
  it("الهيئةُ لا الرقم، والإملاءُ لا الكمّيّة", () => {
    const p = memoryPrompt({ invoiceNumbers: ["6", "5", "4", "3", "2", "1"], items: ["كريمة"], known: [] })!;
    expect(p).toContain("6 · 5 · 4 · 3 · 2");
    expect(p).not.toContain("2 · 1");
    expect(p).toContain("ولا تنسخ رقماً من هذه القائمة");
    expect(p).toContain("من هذا المستند وحده");
  });
});

describe("هيئةُ الرقم", () => {
  const olive = { invoiceNumbers: ["INV-2026-00084", "INV-2026-00071", "INV-2026-00066"], items: [], known: [] };
  it("الحروفُ والأطوالُ كما هي، وكتابتُها لا تهمّ", () => {
    expect(matchesKnownShape("inv-2026-00091", olive)).toBe(true);
    /* الدفترُ يكتب «/» شرطةً كما في اسم الملفّ */
    expect(matchesKnownShape("INV/2026/00091", olive)).toBe(true);
    expect(matchesKnownShape("INV-2026-0091", olive)).toBe(false);
    expect(matchesKnownShape("S16392", olive)).toBe(false);
  });
  it("وبلا هيئةٍ غالبة لا يُحكم", () =>
    expect(matchesKnownShape("7", { invoiceNumbers: ["A-1", "2026/5", "9981"], items: [], known: [] })).toBe(true));
  it("والمرشّحُ من نصّ الورقة: لا تاريخَ ولا مبلغَ ولا رقمٌ سابق", () => {
    const mood = { invoiceNumbers: ["85803", "85411", "84990"], items: [], known: [] };
    expect(shapedCandidates("<td>85803</td> طلب :٨٦٠١٢ في 2026 بمبلغ 1540", mood)).toEqual(["86012"]);
  });
});

describe("الرقمُ الضريبيّ من نصّ الورقة", () => {
  it("رقمُ البائع لا رقمُنا، ولا جزءٌ من رقمٍ أطول، والعربيُّ يُقرأ", () =>
    expect(vatNumbersIn("<td>٣١١٣١٩٠٣٥٥٠٠٠٠٣</td> المشتري 310007971600003 · 93111111111000031", "310007971600003")).toEqual(["311319035500003"]));
  it("وبلا نصٍّ لا شيء", () => expect(vatNumbersIn(null, "310007971600003")).toEqual([]));
});
