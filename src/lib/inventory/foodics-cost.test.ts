import { describe, expect, it } from "vitest";
import { staleFoodicsCosts, type FoodicsCostInput } from "./foodics-cost";

/** كاساتُ ١٢ أونص كما كانت في ٢٢ ديسمبر ٢٠٢٦: ٥٠٠ في الكرتون، ونحو ٣٬٣٨٥ كاسةً في الشهر. */
const cups: FoodicsCostInput = {
  productId: "cups", name: "كاسات ١٢ اونص", packUnit: "كرتون", packMilli: 500_000,
  foodicsMinor: 18_750, invoiceRate: 33_750, usedPacksMicro: 6_770_000, usedRecently: true,
};

describe("تكلفةٌ في فودكس لم تعد ثمنَ الشراء", () => {
  it("نزل السعرُ وبقيت تكلفةُ فودكس: يُقال بالرقمين وأثرِه في الشهر", () => {
    expect(staleFoodicsCosts([cups])).toEqual([
      { productId: "cups", name: "كاسات ١٢ اونص", packUnit: "كرتون", foodicsMinor: 18_750, invoiceMinor: 16_875, monthlyMinor: 12_694 },
    ]);
  });

  it("وارتفع السعرُ: الأثرُ سالب — فودكس يُنقص التكلفة", () => {
    const decaf = { ...cups, productId: "decaf", name: "ديكاف", packUnit: "كيلو", packMilli: 1_000_000, foodicsMinor: 10_000, invoiceRate: 15_390, usedPacksMicro: 1_600_000 };
    expect(staleFoodicsCosts([decaf])[0]).toMatchObject({ invoiceMinor: 15_390, monthlyMinor: -8_624 });
  });

  it("وما صُحّح في فودكس يخرج", () => {
    expect(staleFoodicsCosts([{ ...cups, foodicsMinor: 16_875 }])).toEqual([]);
  });

  it("ولا يُقال ما لا يستحقّ يداً: فرقٌ دون ٥٪، أو أثرٌ دون عشرين ريالاً، أو صنفٌ توقّف", () => {
    expect(staleFoodicsCosts([{ ...cups, foodicsMinor: 17_500 }])).toEqual([]);
    expect(staleFoodicsCosts([{ ...cups, usedPacksMicro: 1_000_000 }])).toEqual([]);
    expect(staleFoodicsCosts([{ ...cups, usedRecently: false }])).toEqual([]);
  });

  it("وثلاثةُ أضعافٍ عبوةٌ خاطئة لا سعرٌ تغيّر — لبندها لا لهذا", () => {
    expect(staleFoodicsCosts([{ ...cups, invoiceRate: 135_000 }])).toEqual([]);
  });

  it("والأكبرُ أثراً أوّلاً", () => {
    const small = { ...cups, productId: "small", usedPacksMicro: 2_000_000 };
    expect(staleFoodicsCosts([small, cups]).map((x) => x.productId)).toEqual(["cups", "small"]);
  });
});
