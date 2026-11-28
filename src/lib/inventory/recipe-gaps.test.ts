import { describe, expect, it } from "vitest";
import { recipeCoverage, shareBp, type RecipeFacts } from "./recipe-gaps";

const recipe = (id: string, patch: Partial<RecipeFacts> = {}): RecipeFacts => ({
  recipeId: `r-${id}`, menuProductId: id, menuProductName: id.toUpperCase(),
  activeVersion: 1, costMinor: 100, costBasis: "INVOICE", costDisagrees: false, ...patch,
});

describe("recipeCoverage", () => {
  it("يزن كلَّ نقصٍ بنصيبه من المبيعات، والأكبرُ أثراً أوّلاً", () => {
    const c = recipeCoverage(
      [recipe("latte"), recipe("cake", { costBasis: "CATALOG" }), recipe("tea", { activeVersion: null })],
      [
        { productId: "latte", name: "Latte", soldMinor: 50_000 },
        { productId: "cake", name: "Cake", soldMinor: 10_000 },
        { productId: "beans", name: "Beans", soldMinor: 20_000 },
        { productId: "tea", name: "Tea", soldMinor: 5_000 },
      ],
      100_000,
      15_000,
    );
    expect(c.coveredMinor).toBe(60_000);
    expect(c.uncoveredMinor).toBe(25_000);
    expect(c.coveredBp).toBe(6000);
    expect(c.gaps.map((g) => [g.kind, g.productId, g.shareBp])).toEqual([
      ["NO_RECIPE", "beans", 2000],
      ["CATALOG_ONLY", "cake", 1000],
      ["DRAFT", "tea", 500],
    ]);
  });

  it("الوصفةُ تُذكر بأشدّ عيوبها وحده", () => {
    const c = recipeCoverage([recipe("x", { costMinor: null, costDisagrees: true, costBasis: "CATALOG" })], [], 1000, 0);
    expect(c.gaps).toHaveLength(1);
    expect(c.gaps[0].kind).toBe("UNKNOWN_COST");
    expect(c.gaps[0].soldMinor).toBe(0);
  });

  it("بلا مبيعاتٍ مستوردة لا نصيبَ ولا تغطية — مجهولٌ لا صفر", () => {
    const c = recipeCoverage([recipe("x", { costDisagrees: true })], [], null, 0);
    expect(c.totalMinor).toBeNull();
    expect(c.coveredBp).toBeNull();
    expect(c.gaps[0].shareBp).toBeNull();
    expect(c.gaps[0].soldMinor).toBeNull();
  });

  it("النصيبُ عددٌ صحيح بنقاط الأساس", () => {
    expect(shareBp(1, 3)).toBe(3333);
    expect(shareBp(5, 0)).toBeNull();
  });
});
