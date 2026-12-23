import { describe, expect, it } from "vitest";
import { diffCorrections } from "./audit";

describe("رصد التصحيحات اليدوية", () => {
  it("لا يرصد شيئاً حين لا يعدّل شيء", () => {
    const x = { invoiceNumber: "260302", totalAmount: "130.00" };
    expect(diffCorrections(x, x)).toEqual({});
  });

  it("يرصد الحقل المعدّل وحده", () => {
    const d = diffCorrections(
      { invoiceNumber: "26O302", totalAmount: "130.00" },
      { invoiceNumber: "260302", totalAmount: "130.00" },
    );
    expect(Object.keys(d)).toEqual(["invoiceNumber"]);
    expect(d.invoiceNumber).toEqual({ from: "26O302", to: "260302" });
  });

  it("يتجاهل فروق المسافات الطرفية", () => {
    expect(diffCorrections({ a: "130.00" }, { a: " 130.00 " })).toEqual({});
  });

  it("يرصد ملء حقل كان فارغاً", () => {
    const d = diffCorrections({ invoiceDate: "" }, { invoiceDate: "2026-08-17" });
    expect(d.invoiceDate).toEqual({ from: "", to: "2026-08-17" });
  });

  it("يعامل غياب الحقل كفراغ لا كقيمة", () => {
    expect(diffCorrections({}, { a: "" })).toEqual({});
    const d = diffCorrections({}, { a: "x" });
    expect(d.a).toEqual({ from: null, to: "x" });
  });

  it("المبلغُ بعملته وفاصلته هو المبلغُ نفسه، والمبلغُ المختلف تصحيح", () => {
    expect(diffCorrections({ totalAmount: "SR 1,059.44", vatAmount: "138.19 ر.س" }, { totalAmount: "1059.44", vatAmount: "138.19" })).toEqual({});
    expect(diffCorrections({ totalAmount: "153.90" }, { totalAmount: "159.29" }).totalAmount).toEqual({ from: "153.90", to: "159.29" });
    expect(Object.keys(diffCorrections({ totalAmount: "15,8O" }, { totalAmount: "15.80" }))).toEqual(["totalAmount"]);
  });

  it("إجماليُّ الكشف رصيدُه الختاميّ كما قُرئ — لا كتابةَ بيد", () => {
    expect(diffCorrections({ totalAmount: "", closingBalance: "SR 2,624.88" }, { totalAmount: "2624.88" })).toEqual({});
    expect(diffCorrections({ totalAmount: "", closingBalance: "565.00" }, { totalAmount: "600" }).totalAmount).toEqual({ from: "565.00", to: "600" });
  });
});
