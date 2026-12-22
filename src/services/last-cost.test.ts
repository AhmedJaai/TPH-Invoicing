import { describe, expect, it } from "vitest";
import type { PurchaseLineInput } from "@/lib/inventory/purchases";
import { fallbackCosts } from "./inventory.service";

const line = (day: string, kilos: string, totalMinor: number, id = `${day}-${kilos}-${totalMinor}`): PurchaseLineInput => ({
  lineId: id, invoiceId: "i", invoiceNumber: "1", supplierName: "محمصة", invoiceDate: day, receiptKnown: false, description: "بنّ",
  productId: "p", qty: kilos, lineTotalMinor: totalMinor, packSize: "1", contentUnit: "KG", contentQuantity: "1", notStock: false,
});
const units = new Map([["p", "KG" as const]]);
const rate = (lines: PurchaseLineInput[]) => fallbackCosts(lines, units).get("p");

describe("آخرُ كلفةٍ للصنف", () => {
  it("صنفٌ بسعرين في يومٍ واحد: كلفتُه متوسّطُهما بالكمّيّة، أيّاً كان ترتيبُ القراءة", () => {
    /* ٥ كيلو بـ١٥٥ وكيلوان بـ١٦٠ في فاتورةٍ واحدة — كان ربحُ الشهر يتغيّر ١٩ ريالاً بترتيب الصفّين */
    const a = line("2026-11-25", "5", 77_500), b = line("2026-11-25", "2", 32_000);
    expect(rate([a, b])).toBe(rate([b, a]));
    expect(rate([a, b])).toBe(rate([line("2026-11-25", "7", 109_500)]));
  });

  it("والأحدثُ يغلب ما قبله وحدَه", () => {
    const old = line("2026-11-10", "5", 80_000), last = line("2026-11-25", "5", 77_500);
    expect(rate([old, last])).toBe(rate([last]));
    expect(rate([last, old])).toBe(rate([last]));
  });

  it("وما جُهلت كمّيّتُه أو ثمنُه لا يمحو كلفةً معروفة", () => {
    const known = line("2026-11-10", "5", 80_000);
    expect(rate([known, { ...line("2026-11-25", "5", 0) }])).toBe(rate([known]));
    expect(rate([known, { ...line("2026-11-25", "5", 77_500), qty: null }])).toBe(rate([known]));
  });
});
