import { describe, expect, it } from "vitest";
import { explainGap, gapCauseLine, reissueOf, type WhyInvoice, type WhyPayment } from "./statement-why";

const pay = (id: string, amountMinor: number, o: Partial<WhyPayment> = {}): WhyPayment =>
  ({ paymentId: id, day: "2026-11-29", amountMinor, method: "OWNER_ACCOUNT", inBank: false, invoices: [{ invoiceId: "i", invoiceNumber: "SI-0204" }], ...o });
const inv = (invoiceNumber: string, day: string, totalMinor: number, o: Partial<WhyInvoice> = {}): WhyInvoice =>
  ({ invoiceId: invoiceNumber, invoiceNumber, day, totalMinor, creditedMinor: 0, inStatement: true, ...o });

describe("سببُ فرق الكشف: القيدُ الواحد الذي يساويه", () => {
  it("لوريفا: ينقصنا ٢٥٣٫٠٤ وعندنا دفعةُ مالكٍ بـ٢٥٣ لا يعرفها البنك", () => {
    const c = explainGap(-253_04, [pay("o", 253_00), pay("t", 4174_00, { inBank: true, method: "BANK_TRANSFER" })], []);
    expect(c).toMatchObject({ kind: "PAYMENT", payment: { paymentId: "o" } });
    expect(gapCauseLine(c!)).toContain("253.00 من حساب المالك");
    expect(gapCauseLine(c!)).toContain("SI-0204");
    expect(gapCauseLine(c!)).toContain("فألغِها");
  });

  it("ما لا حركةَ له أولى من حوالةٍ بالمبلغ نفسه، واثنتان بلا حركةٍ لا يُختار بينهما", () => {
    const bank = pay("b", 253_00, { inBank: true, method: "BANK_TRANSFER" });
    expect(explainGap(-253_00, [bank, pay("o", 253_00)], [])).toMatchObject({ payment: { paymentId: "o" } });
    expect(gapCauseLine(explainGap(-253_00, [bank], [])!)).toContain("خرجت من البنك");
    expect(explainGap(-253_00, [pay("o", 253_00), pay("p", 253_00)], [])).toBeNull();
    expect(explainGap(-253_00, [bank, { ...bank, paymentId: "b2" }], [])).toBeNull();
  });

  it("أفال: يزيدنا ٨٨٠٫٠٤ وهي فاتورةٌ ليست في كشفه، وبديلتُها فيه بما بقي بعد الإشعار", () => {
    const old = inv("INV/2026/00294", "2026-12-15", 880_04, { creditedMinor: 23_00, inStatement: false });
    const c = explainGap(880_04, [], [old, inv("INV/2026/00295", "2026-12-17", 857_04), inv("INV/2026/00276", "2026-12-06", 708_40)]);
    expect(c).toMatchObject({ kind: "INVOICE", invoice: { invoiceNumber: "INV/2026/00294" }, reissuedAs: { invoiceNumber: "INV/2026/00295" } });
    expect(gapCauseLine(c!)).toContain("الشراء واحد");
    expect(gapCauseLine(c!)).toContain("بقي منها 857.04 بعد إشعار دائن");
    /* والفرقُ بعد الإشعار سببُه نفسُه */
    expect(explainGap(857_04, [], [old, inv("INV/2026/00295", "2026-12-17", 857_04)])).toMatchObject({ kind: "INVOICE" });
  });

  it("البديلةُ بعد أصلها بأيّامٍ لا قبله ولا بعد شهر، وما ذكره كشفُه ليس مستبدَلاً", () => {
    const old = inv("A", "2026-12-10", 303_60, { inStatement: false });
    expect(reissueOf(old, [inv("B", "2026-12-13", 303_60)])?.invoiceNumber).toBe("B");
    expect(reissueOf(old, [inv("B", "2026-12-07", 303_60)])).toBeNull();
    expect(reissueOf(old, [inv("B", "2027-01-13", 303_60)])).toBeNull();
    expect(reissueOf(old, [inv("B", "2026-12-13", 303_60), inv("C", "2026-12-14", 303_60)])).toBeNull();
    expect(reissueOf({ ...old, inStatement: true }, [inv("B", "2026-12-13", 303_60)])).toBeNull();
  });

  it("فرقٌ في حدود الريال ليس فرقاً، ومبلغٌ لا يساويه شيءٌ لا يُخمَّن له سبب", () => {
    expect(explainGap(-99, [pay("o", 99)], [])).toBeNull();
    expect(explainGap(-400_00, [pay("o", 253_00)], [])).toBeNull();
    expect(explainGap(400_00, [], [inv("A", "2026-12-10", 303_60, { inStatement: false })])).toBeNull();
  });
});
