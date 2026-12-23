import { describe, expect, it } from "vitest";
import { recipeFix, type SoldLineInput } from "./consumption";
import { RECIPE_EPOCH, withTodaysQuantities, type RecipeIngredientInput, type RecipeVersionInput } from "./recipe";
import { ingredientChanges, isSubstitution, moved, planStart } from "./recipe-batch";

const ing = (productId: string, quantityMilli: number, unit: RecipeIngredientInput["unit"] = "PIECE"): RecipeIngredientInput => ({ productId, quantityMilli, unit, prepLossBp: null });
const version = (id: string, from: string, to: string | null, ingredients: RecipeIngredientInput[]): RecipeVersionInput => ({
  id, recipeId: "r", menuProductId: "latte", version: Number(id.slice(1)), status: "ACTIVE", effectiveFrom: from, effectiveTo: to,
  yieldQuantityMilli: null, yieldUnit: null, ingredients,
});
const sale = (businessDate: string, quantityMilli: number): SoldLineInput => ({
  saleId: "s", lineId: `l${businessDate}`, businessDate, posProductName: "Latte", posProductExternalId: "x", menuProductId: "latte",
  quantityMilli, lineTotalMinor: 1_800, isVoid: false, isRefund: false, isComplimentary: false, modifierExternalIds: [],
} as unknown as SoldLineInput);

describe("ما اختلف بين وصفتين", () => {
  it("الكمّيّةُ نفسُها بوحدةٍ أخرى ليست اختلافاً", () => {
    expect(ingredientChanges([ing("bean", 18, "KG")], [ing("bean", 18_000, "G")])).toEqual([]);
  });
  it("كمّيّةٌ صُحّحت، ومكوّنٌ أُضيف، ومكوّنٌ خرج — كلٌّ باسمه", () => {
    const c = ingredientChanges([ing("lid", 1_000), ing("cup", 1_000)], [ing("lid", 200), ing("cake", 1_000)]);
    expect(c).toEqual([
      expect.objectContaining({ productId: "lid", before: 1_000, after: 200 }),
      expect.objectContaining({ productId: "cup", after: null }),
      expect.objectContaining({ productId: "cake", before: null }),
    ]);
  });
  it("بنٌّ خرج ودخل غيرُه استبدالٌ وقع يومَه — لا خطأٌ يُطبَّق على ما مضى", () => {
    expect(isSubstitution(ingredientChanges([ing("colombia", 18_000, "G")], [ing("ethiopia", 18_000, "G")]))).toBe(true);
    expect(isSubstitution(ingredientChanges([ing("lid", 1_000)], [ing("lid", 200)]))).toBe(false);
    /* قطعةُ كيكٍ أُضيفت إلى وصفةٍ لم تكن فيها: نقصٌ أُكمل */
    expect(isSubstitution(ingredientChanges([ing("box", 1_000)], [ing("box", 1_000), ing("cake", 1_000)]))).toBe(false);
  });
});

describe("من أيّ يومٍ تسري المصحَّحة", () => {
  const base = { target: "2026-12-01", currentFrom: "2026-12-23", previousFrom: RECIPE_EPOCH, countedThrough: null };
  it("من اليوم المختار، والسابقةُ تنتهي قبله", () => {
    expect(planStart(base)).toEqual({ from: "2026-12-01", replacesPrevious: false });
  });
  it("ولا تعبر سابقةً بدأت بعده: تحلّ محلّها من يومها", () => {
    expect(planStart({ ...base, previousFrom: "2026-12-16" })).toEqual({ from: "2026-12-16", replacesPrevious: true });
  });
  it("ولا تمسّ جرداً مقفَلاً عُدّ فيه ما اختلف", () => {
    expect(planStart({ ...base, countedThrough: "2026-12-19" })).toEqual({ from: "2026-12-20", replacesPrevious: false });
    expect(planStart({ ...base, countedThrough: "2026-12-22" })).toBeNull();
  });
  it("والنسخُ بعد التقديم لا تتداخل", () => {
    const vs = [version("v1", RECIPE_EPOCH, "2026-12-22", [ing("lid", 1_000)]), version("v2", "2026-12-23", null, [ing("lid", 200)])];
    const after = moved(vs, new Map([["v2", { from: "2026-12-01", replacesPrevious: false, previousId: "v1" }]]));
    expect(after.map((v) => [v.effectiveFrom, v.effectiveTo])).toEqual([[RECIPE_EPOCH, "2026-11-30"], ["2026-12-01", null]]);
    const replaced = moved(vs, new Map([["v2", { from: RECIPE_EPOCH, replacesPrevious: true, previousId: "v1" }]]));
    expect(replaced[0].status).toBe("ARCHIVED");
  });
});

describe("«أين الفاتورة؟» لا يُسأل عمّا فسّره تصحيحُ الوصفة", () => {
  const vs = [version("v1", RECIPE_EPOCH, "2026-12-22", [ing("lid", 1_000), ing("old-bean", 18_000, "G")]), version("v2", "2026-12-23", null, [ing("lid", 200), ing("new-bean", 18_000, "G")])];
  it("الكمّيّةُ المصحَّحة تُردّ على ما مضى، والبنُّ المستبدَل يبقى كما صُرف", () => {
    const [old] = withTodaysQuantities(vs);
    expect(old.ingredients).toEqual([ing("lid", 200), ing("old-bean", 18_000, "G")]);
  });
  it("وما زادته القديمة يُحسب بالصنف", () => {
    const fix = recipeFix([sale("2026-12-10", 10_000)], vs);
    /* عشرةُ أكواب: عشرةُ أغطيةٍ حُسبت والخارجُ اثنان */
    expect(fix.get("lid")).toBe(8_000);
    expect(fix.has("old-bean")).toBe(false);
  });
  it("وبلا تصحيحٍ لا شيءَ يُحسب", () => {
    expect(recipeFix([sale("2026-12-10", 10_000)], [vs[1]]).size).toBe(0);
    expect(withTodaysQuantities([vs[1]])).toHaveLength(1);
  });
});
