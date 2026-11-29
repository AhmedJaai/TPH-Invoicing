import { describe, expect, it } from "vitest";
import { flowIssues, triageFlow, type FlowTriageRow } from "./flow-triage";

const ready: FlowTriageRow = {
  productId: "p",
  category: "COFFEE",
  openingText: "2 كجم",
  purchasesText: "1 كجم",
  consumptionText: "1.5 كجم",
  expected: "1.5 كجم",
  expectedBelowZero: false,
};

describe("flowIssues — ما ينقص الصنفَ قبل العدّ", () => {
  it("معادلةٌ كاملةٌ موجبة: لا شيء", () => {
    expect(flowIssues(ready, false)).toEqual([]);
  });

  it("«لا مشتريات» صفرٌ بدليل لا نقص — والمجهولُ وحده سبب", () => {
    expect(flowIssues({ ...ready, purchasesText: "0 كجم" }, false)).toEqual([]);
    expect(flowIssues({ ...ready, purchasesText: null, expected: null }, false)).toEqual(["PURCHASES"]);
  });

  it("الاستلامُ المعلَّق يُسمّى وحده، ولا يُعدّ معه «مشتريات غير معروفة»", () => {
    expect(flowIssues({ ...ready, purchasesText: null, expected: null }, true)).toEqual(["DUPLICATE"]);
  });

  it("كلُّ مجهولٍ سببٌ مستقلّ — والمجهولُ المتوقَّع لا يُقال تحت الصفر", () => {
    expect(
      flowIssues({ ...ready, openingText: null, consumptionText: null, expected: null, expectedBelowZero: false }, false),
    ).toEqual(["OPENING", "RECIPE"]);
  });

  it("متوقَّعٌ معروف تحت الصفر يحتاجه وإن عُرفت حدودُه كلّها", () => {
    expect(flowIssues({ ...ready, expected: "-0.5 كجم", expectedBelowZero: true }, false)).toEqual(["BELOW_ZERO"]);
  });
});

describe("triageFlow — جوابُ الخطوة وأبوابُها", () => {
  const cats = [{ key: "COFFEE", label: "قهوة" }, { key: "MILK", label: "حليب" }, { key: "EMPTY", label: "فارغ" }];
  const rows: FlowTriageRow[] = [
    { ...ready, productId: "a" },
    { ...ready, productId: "b", openingText: null, expected: null },
    { ...ready, productId: "c", category: "MILK", purchasesText: null, expected: null },
    { ...ready, productId: "d", category: "OTHER" },
  ];

  it("الجاهزُ والمحتاجُ يجمعان الكلّ، والسببُ يُعدّ بأصنافه", () => {
    const t = triageFlow(rows, new Set(["c"]), cats);
    expect(t.total).toBe(4);
    expect(t.settled).toBe(2);
    expect(t.needs).toBe(2);
    expect(t.byIssue).toEqual({ OPENING: 1, PURCHASES: 0, DUPLICATE: 1, RECIPE: 0, BELOW_ZERO: 0 });
  });

  it("الأبوابُ بترتيبها، والفارغُ يسقط، وما لا باب له يُلحَق ولا يضيع", () => {
    const t = triageFlow(rows, new Set(), cats);
    expect(t.groups.map((g) => g.key)).toEqual(["COFFEE", "MILK", "OTHER"]);
    const coffee = t.groups[0]!;
    expect(coffee.settled.map((r) => r.productId)).toEqual(["a"]);
    expect(coffee.needs.map((n) => [n.row.productId, n.issues])).toEqual([["b", ["OPENING"]]]);
    expect(t.groups.flatMap((g) => [...g.settled, ...g.needs.map((n) => n.row)]).length).toBe(rows.length);
  });

  it("لا أصناف: لا يقول «كلّها جاهزة» — الكلّ صفر، فيُعرف أنّه لا شيء", () => {
    const t = triageFlow([], new Set(), cats);
    expect(t).toMatchObject({ total: 0, settled: 0, needs: 0, groups: [] });
  });
});
