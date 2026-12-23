import { describe, expect, it } from "vitest";
import { formatDay } from "@/lib/riyadh-time";
import { findPastEmpty, lastBoughtWords, pastEmptyWords } from "./past-empty";

/** حليبُ نادك كما كان في أوّل نوفمبر: ٢١ لتراً عُدّت في ٢٤ أكتوبر، ويُصرف أربعةٌ في اليوم. */
const milk = (beyondMilli: number, over: object = {}) => ({
  productId: "milk", name: "حليب ", baseUnit: "L" as const,
  count: { day: "2026-10-24", milli: 21_000, source: "OURS" as const },
  cover: { onShelfMilli: 0, onShelfMinor: 0, dailyUseMilli: 4_000, daysLeft: 0, beyondMilli }, ...over,
});

describe("findPastEmpty — لا يُباع من رفٍّ فارغ", () => {
  it("يُسأل من ثلاثة أيّام صرفٍ فوق الرفّ، وبعدد أيّامه", () => {
    expect(findPastEmpty([milk(11_999)])).toEqual([]);
    expect(findPastEmpty([milk(18_000)])).toMatchObject([{ productId: "milk", name: "حليب", countDay: "2026-10-24", days: 4, last: null }]);
    expect(findPastEmpty([milk(18_000, { count: null }), milk(18_000, { cover: null })])).toEqual([]);
  });

  it("الأبعدُ أوّلاً، ومعه آخرُ شراءٍ ودورتُه", () => {
    const got = findPastEmpty([milk(12_000), milk(40_000, { productId: "syrup", name: "سيرب" })], new Map([["milk", { day: "2026-10-24", supplierName: "الألبان", rhythmDays: 6 }]]));
    expect(got.map((x) => x.productId)).toEqual(["syrup", "milk"]);
    expect(got[1].last).toEqual({ day: "2026-10-24", supplierName: "الألبان", rhythmDays: 6 });
  });

  it("تُقال الوقائعُ ولا يُجزم بالسبب: شراءٌ لم يُسجَّل أو عدٌّ ناقص", () => {
    const [x] = findPastEmpty([milk(18_000)], new Map([["milk", { day: "2026-10-24", supplierName: "الألبان", rhythmDays: 6 }]]));
    const words = pastEmptyWords(x);
    for (const part of [formatDay("2026-10-24"), "21", "18", "الألبان", "يُشترى كل"]) expect(words).toContain(part);
    expect(words).not.toContain("نفد");
    expect(lastBoughtWords({ day: "2026-10-24", supplierName: "الألبان", rhythmDays: null })).not.toContain("يُشترى كل");
    expect(lastBoughtWords(null)).toBe("لا فاتورة شراء مربوطة به");
  });
});
