import { describe, expect, it } from "vitest";
import { explainPurchases } from "./purchase-why";
import { longCover } from "./stock-balance";

const item = (name: string, daysLeft: number | null, onShelfMinor: number | null, purchasedMinor: number | null) => ({
  productId: name, name, baseUnit: "PIECE" as const, purchasedMinor,
  cover: { onShelfMilli: (daysLeft ?? 10) * 1000, onShelfMinor, dailyUseMilli: daysLeft === null ? 0 : 1000, daysLeft, beyondMilli: 0 },
});

describe("لماذا ارتفعت المشتريات؟", () => {
  it("ما يكفي أكثر من شهرين: يُذكر ما بعد الشهرين منه لا كلُّه، الأكثرُ مالاً أوّلاً", () => {
    const rows = longCover([item("فلتر", 120, 100_000, 0), item("كاسات", 240, 960_000, 0), item("حليب", 5, 50_000, 0), item("شاي", 300, 5_000, 0), item("بلا سعر", 300, null, 0), item("بلا صرف", null, 90_000, 0)]);
    expect(rows.map((r) => [r.name, r.beyondMinor])).toEqual([["كاسات", 720_000], ["فلتر", 50_000]]);
  });
  it("المخزَّنُ ممّا اشتُري هذا الشهر وحده، وما ليس بضاعة — وما قلّ عن العُشر لا يُذكر", () => {
    const cups = item("كاسات", 240, 960_000, 860_000);
    expect(explainPurchases(4_000_000, [cups], 1_100_000)).toEqual({ stockedUp: { minor: 720_000, topName: "كاسات", topDays: 240 }, notGoods: 1_100_000 });
    /* كاساتٌ من الشهر الماضي ليست سببَ ارتفاع هذا الشهر */
    expect(explainPurchases(4_000_000, [item("كاسات", 240, 960_000, 0)], 100_000)).toBeNull();
    expect(explainPurchases(4_000_000, [item("كاسات", 240, 960_000, null)], 900_000)).toEqual({ stockedUp: null, notGoods: 900_000 });
  });
});
