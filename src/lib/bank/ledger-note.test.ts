import { describe, expect, it } from "vitest";
import { ledgerNote } from "./ledger-note";

describe("سطرُ الحركة المقروء", () => {
  it("غرضُ الحوالة داخل البنك، وبلا رموزه", () => {
    expect(ledgerNote("مؤسسة تجريبية BEN ID:4030000000 شراء بضاعة 10210000000109 الأهلي إي كورب مرجع1")).toBe("شراء بضاعة");
    expect(ledgerNote("موظف تجريبي BEN ID:2100000000 BV:رواتب شهرية 11100000000010 الأهلي إي كورب")).toBe("رواتب شهرية");
  });
  it("وإلى بنكٍ آخر، ورقمُ السداد", () => {
    expect(ledgerNote("حوالات تحت الطلب20261217S X1 TEST CO BENBK:AL INMA BANK Business contracts-Trade شراء بضاعة SAUDI ARABIA REMB")).toBe("شراء بضاعة");
    expect(ledgerNote("Test Utility رقم السداد30150000000 هاتف الأهلي مرجع سداد7")).toBe("سداد برقم 30150000000");
  });
  it("والغرضُ برمزه وإنجليزيّته يُقرأ بالعربيّة، والمسافةُ المزدوجة لا تكسره", () => {
    expect(ledgerNote("تجربة BEN ID:4030000000 BB:Buying Goods 10210000000109 الأهلي")).toBe("شراء بضاعة");
    expect(ledgerNote("تجربة BEN ID:2100000000 BV:Monthly  Salary 11100000000010 الأهلي")).toBe("رواتب شهرية");
    expect(ledgerNote("تجربة BEN ID:2100000000 BC:Operating Expenses 11100000000010 الأهلي")).toBe("مصاريف تشغيلية");
    expect(ledgerNote("تجربة BEN ID:2100000000 PA:Transfer to Family and Friends 11100000000010 الأهلي")).toBe("تحويل إلى الأهل والأصدقاء");
  });
  it("وما لا يُعرف شكلُه لا يُخمَّن", () => {
    expect(ledgerNote("CITY:Digital Channel")).toBeNull();
    expect(ledgerNote(null)).toBeNull();
  });
});
