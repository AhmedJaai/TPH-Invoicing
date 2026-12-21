import { describe, expect, it } from "vitest";
import { INVOICE_KINDS, INVOICE_KIND_LABEL, invoiceKindOf, kindColumns, kindEffect } from "./invoice-kind";

describe("نوعُ الفاتورة", () => {
  it("كلُّ نوعٍ يُكتب ويُقرأ كما هو — ولا يكون أصلاً ومصروفاً معاً", () => {
    for (const kind of INVOICE_KINDS) {
      const c = kindColumns(kind);
      expect(invoiceKindOf(c)).toBe(kind);
      expect(c.isFixedAsset && c.operatingKind !== null).toBe(false);
      expect(INVOICE_KIND_LABEL[kind]).toBeTruthy();
    }
  });

  it("الفاتورةُ القديمة بلا نوعٍ بضاعة، وقيمةٌ مجهولة لا تُخرجها من التكلفة", () => {
    expect(invoiceKindOf({ isFixedAsset: false, operatingKind: null })).toBe("GOODS");
    expect(invoiceKindOf({ isFixedAsset: false, operatingKind: "شيء" })).toBe("GOODS");
  });

  it("ويُقال أين تقع في الربح", () => {
    expect(kindEffect("GOODS")).toContain("تكلفة المبيعات");
    expect(kindEffect("ASSET")).toContain("خارج حساب الربح");
    expect(kindEffect("MARKETING")).toContain("داخل الربح");
  });
});
