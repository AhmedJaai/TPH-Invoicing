import { describe, expect, it } from "vitest";
import { impliedUnitMinor, likelySeller, type PaidWithoutInvoice } from "./no-invoice-seller";

const p = (name: string, over: Partial<PaidWithoutInvoice> = {}): PaidWithoutInvoice => ({ supplierId: name, name, slug: "s", paidMinor: 3_120_00, transfers: 3, firstDay: "2026-07-06", lastDay: "2026-09-17", ...over });

describe("من باع ما لا فاتورةَ له؟", () => {
  it("«براوني» ومورّدٌ في اسمه «براونيز»: قرينةٌ تُعرض", () => {
    expect(likelySeller("براوني", [p("بيت البراونيز"), p("خردوات")])?.name).toBe("بيت البراونيز");
    expect(likelySeller("Brownie", [p("Home Brownies")])?.name).toBe("Home Brownies");
  });
  it("ولا يُجمع بين اسمين بكلمةٍ عامّة أو حروفٍ قليلة", () => {
    expect(likelySeller("حليب نادك", [p("محمصة الحي"), p("حلويات جدة")])).toBeNull();
    expect(likelySeller("قهوة اليوم", [p("رفاهية القهوة")])).toBeNull();
    expect(likelySeller("سكر", [p("سكري")])).toBeNull();
  });
  it("واثنان يشبهانه: لا يُختار بينهما، ومن لم يُدفع له شيءٌ لا يُذكر", () => {
    expect(likelySeller("براوني", [p("براونيز أ"), p("براونيز ب")])).toBeNull();
    expect(likelySeller("براوني", [p("براونيز", { paidMinor: 0 })])).toBeNull();
  });
  it("كلفةُ الحبّة لو كان الدفعُ كلُّه ثمنَها", () => {
    expect(impliedUnitMinor(3_120_00, 743_000, 1_000)).toBe(420);
    expect(impliedUnitMinor(3_120_00, 0, 1_000)).toBeNull();
  });
});
