import { describe, expect, it } from "vitest";
import { resolveReadLines } from "@/lib/line-pricing";
import { applyLineEdit, lineDoubt, printedDiffers, reviewLinesOf, reviewLinesTotal, shownUnitMinor, type ReviewLine } from "./review-lines";

const line = (over: Partial<ReviewLine> = {}): ReviewLine => ({
  description: "حليب كامل الدسم", quantity: "15", unitPrice: "16.00", lineTotal: "240.00", check: "PROVEN", ...over,
});
const edited = (l: ReviewLine, e: Partial<ReviewLine>) => {
  const r = applyLineEdit(l, { description: l.description, quantity: l.quantity, lineTotal: l.lineTotal, ...e });
  if (!r.ok) throw new Error(r.error);
  return r.line;
};

describe("بنودُ المراجعة", () => {
  it("تُقرأ من أيّ شكلٍ وصل، ولا يُخترع بند", () => {
    expect(reviewLinesOf(null)).toEqual([]);
    expect(reviewLinesOf({ lines: "x" })).toEqual([]);
    expect(reviewLinesOf({ lines: [null, { description: "سكر", quantity: 3 }] })).toMatchObject([{ description: "سكر", quantity: "", lineTotal: "" }]);
  });

  it("يُسأل عمّا لا يستقيم وعمّا لم تُقرأ كمّيّتُه، ولا يُسأل عمّا كتبه إنسان", () => {
    expect(lineDoubt(line())).toBeNull();
    expect(lineDoubt(line({ check: "PRINTED" }))).toBe("MATH");
    expect(lineDoubt(line({ quantity: "" }))).toBe("QTY");
    expect(lineDoubt(line({ quantity: "", byHand: true }))).toBeNull();
  });

  it("سعرُ الوحدة والمجموعُ مجهولان إن غاب ما يُحسبان منه — لا أصفار", () => {
    expect(shownUnitMinor(line())).toBe(1600);
    expect(shownUnitMinor(line({ quantity: "" }))).toBeNull();
    expect(reviewLinesTotal([line(), line({ lineTotal: "" })])).toBeNull();
    expect(reviewLinesTotal([])).toBeNull();
    expect(reviewLinesTotal([line(), line()])).toBe(48000);
  });

  it("تصحيحُ الاسم لا يمسّ الأرقام؛ وتصحيحُ الكمّيّة يُسقط السعرَ المقروء", () => {
    expect(edited(line(), { description: "حليب قليل الدسم" })).toMatchObject({ unitPrice: "16.00", check: "PROVEN", description: "حليب قليل الدسم" });
    expect(edited(line(), { quantity: "١٠" })).toMatchObject({ quantity: "10", unitPrice: "", byHand: true });
  });

  it("يُعرض ما في الورقة حين يخالف الاسمَ المكتوب، ولا يُعرض لهمزةٍ أو مسافةٍ أو ترتيب", () => {
    const [known, same] = reviewLinesOf({ lines: [
      { description: "حليب المراعي كامل الدسم", printed: "حليب المراعى كمل الدسم", quantity: "2", lineTotal: "10" },
      { description: "أكواب 8 اونز", printed: "اكواب  8 اونز", quantity: "2", lineTotal: "10" },
    ] });
    expect(printedDiffers(line({ description: "أكياس نفايات مقاس 30 10كيلو", printed: "أكياس نفايات مقاس 10 30 كيلو" }))).toBeNull();
    expect(printedDiffers(known)).toBe("حليب المراعى كمل الدسم");
    expect(printedDiffers(same)).toBeNull();
  });

  it("من صحّح الاسمَ حسمه: لا يبقى معه ما قُرئ ولا «صنف جديد»؛ ومن صحّح الكمّيّةَ وحدها بقيا", () => {
    const l = line({ printed: "حليب كمل", newItem: true });
    expect(edited(l, { description: "حليب لوز" })).toMatchObject({ printed: undefined, newItem: undefined });
    expect(edited(l, { quantity: "10" })).toMatchObject({ printed: "حليب كمل", newItem: true, byHand: true });
  });

  it("المشكوكُ فيه إن أُقرّ كما هو حُسم", () => {
    expect(lineDoubt(edited(line({ check: "PRINTED" }), {}))).toBeNull();
    expect(lineDoubt(edited(line({ quantity: "" }), {}))).toBeNull();
  });

  it("ما لا يُقرأ رقماً يُردّ بحقله", () => {
    const e = { description: "س", quantity: "2", lineTotal: "10" };
    expect(applyLineEdit(line(), { ...e, description: " " })).toMatchObject({ ok: false, field: "description" });
    expect(applyLineEdit(line(), { ...e, quantity: "صفر" })).toMatchObject({ ok: false, field: "quantity" });
    expect(applyLineEdit(line(), { ...e, lineTotal: "" })).toMatchObject({ ok: false, field: "lineTotal" });
  });

  it("والخادمُ يقيّد ما كتبه الإنسان ولا يبدّله بالسعر المعتاد", () => {
    const usual = () => 1600;
    const read = line({ quantity: "6", unitPrice: "", lineTotal: "240.00" });
    expect(resolveReadLines([read], 24000, usual)[0].qtyText).toBe("15");
    expect(resolveReadLines([edited(read, { quantity: "10" })], 24000, usual)[0]).toMatchObject({ qtyText: "10", effectiveUnitMinor: 2400, netTotalMinor: 24000 });
  });
});
