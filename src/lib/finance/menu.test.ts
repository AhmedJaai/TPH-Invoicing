import { describe, expect, it } from "vitest";
import { buildMenu, familyKey, priceTrial, type MenuItemInput } from "./menu";

const item = (name: string, units: number, price: number, cost: number | null, over: Partial<MenuItemInput> = {}): MenuItemInput => ({
  key: name, name, quantityMilli: units * 1000, salesMinor: units * price * 100, costMinor: cost === null ? null : Math.round(units * cost * 100),
  firstDay: "2026-05-01", lastDay: "2026-12-20", previousQuantityMilli: 0, ingredients: ["حليب"], ...over,
});
const verdicts = (items: MenuItemInput[]) => Object.fromEntries(buildMenu(items, "2026-12-01")!.families.map((f) => [f.name, f.verdict]));

describe("القائمة", () => {
  it("البارد والحارّ صنفٌ واحد باسمٍ بلا «Iced»", () => {
    expect(familyKey("Iced V60 Ethiopia")).toBe(familyKey("Hot V60 Ethiopia"));
    const f = buildMenu([item("Iced latte", 10, 19, 3), item("Latte", 5, 17, 3)], "2026-12-01")!.families;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ name: "Latte", quantityMilli: 15_000 });
    expect(f[0].parts.map((p) => p.name)).toEqual(["Iced latte", "Latte"]);
  });

  it("الحكمُ بالريال لا بالنسبة: كيكةٌ هامشُها أقلّ تُبقي أكثر فلا يُقال ارفع سعرها", () => {
    const m = buildMenu([item("قهوة", 100, 14, 1.7), item("كيكة", 80, 27, 9.8)], "2026-12-01")!;
    const [cake, coffee] = ["كيكة", "قهوة"].map((n) => m.families.find((f) => f.name === n)!);
    expect(cake.marginBp!).toBeLessThan(coffee.marginBp!);
    expect(cake.keepUnitMinor!).toBeGreaterThan(coffee.keepUnitMinor!);
    expect(cake.verdict).toBe("STAR");
    expect(coffee.verdict).toBe("PRICE");
  });

  it("القليلُ لا يُراجَع بقاؤه إلّا إن اشتُري له شيءٌ وحده", () => {
    const v = verdicts([item("قهوة", 100, 19, 2), item("كابتشينو", 5, 12, 3), item("كوكي", 5, 12, 5, { ingredients: ["كوكي جاهز"] }), item("كولومبيا", 6, 30, 4)]);
    expect(v).toMatchObject({ قهوة: "STAR", كابتشينو: "QUIET", كوكي: "REVIEW", كولومبيا: "SHOW" });
  });

  it("ما غاب أيّاماً يُحكم عليه بما كان سيُباع لا بما بيع — والمالُ يبقى ممّا بيع وحده", () => {
    const items = [item("قهوة", 100, 19, 2), item("يمني", 40, 26, 7, { ingredients: ["بن يمني"] }), item("كوكي", 5, 12, 5, { ingredients: ["كوكي جاهز"] })];
    const [plain, seen] = [buildMenu(items, "2026-12-01")!, buildMenu(items, "2026-12-01", { يمني: 30_000 })!];
    const yemen = (m: typeof plain) => m.families.find((f) => f.name === "يمني")!;
    expect(yemen(plain)).toMatchObject({ verdict: "STAR", missedMilli: 0 });
    const few = [item("قهوة", 100, 19, 2), item("كوكي", 5, 12, 5, { ingredients: ["كوكي جاهز"] })];
    expect(buildMenu(few, "2026-12-01")!.families.find((f) => f.name === "كوكي")!.verdict).toBe("REVIEW");
    expect(buildMenu(few, "2026-12-01", { كوكي: 60_000 })!.families.find((f) => f.name === "كوكي")!.verdict).toBe("PRICE");
    expect(yemen(seen)).toMatchObject({ quantityMilli: 40_000, missedMilli: 30_000, keepMinor: yemen(plain).keepMinor });
    expect([seen.popularMilli, seen.averageKeepUnitMinor, seen.keepMinor]).toEqual([plain.popularMilli, plain.averageKeepUnitMinor, plain.keepMinor]);
  });

  it("الجديدُ لا يُحكم عليه، وما كلفتُه مجهولة أو لا تُصدَّق لا يدخل المتوسّط", () => {
    const m = buildMenu([item("قهوة", 100, 19, 2), item("كرمبل", 60, 29, 0.42), item("كعكة", 60, 29, null), item("ماتشا", 90, 25, 5, { firstDay: "2026-12-10" })], "2026-12-01")!;
    const by = Object.fromEntries(m.families.map((f) => [f.name, f]));
    expect(by["كرمبل"]).toMatchObject({ verdict: "UNKNOWN", suspect: true });
    expect(by["كعكة"]).toMatchObject({ verdict: "UNKNOWN", keepMinor: null, suspect: false });
    expect(by["ماتشا"].verdict).toBe("NEW");
    expect(m.keepMinor).toBe(by["قهوة"].keepMinor! + by["ماتشا"].keepMinor!);
  });

  it("بلا صنفٍ تُعرف كلفتُه لا جواب", () => {
    expect(buildMenu([item("x", 5, 10, null)], "2026-12-01")).toBeNull();
  });
});

describe("تجربةُ السعر", () => {
  it("كم يجوز أن يترك: عند حدّه يبقى الربحُ كما كان", () => {
    const t = priceTrial({ priceMinor: 14_00, keepUnitMinor: 10_38, weeklyMilli: 205_000 }, 100)!;
    expect(t.newPriceMinor).toBe(15_00);
    expect(t.extraUnitMinor).toBe(87);
    const before = 10_38 * 205;
    const after = (10_38 + t.extraUnitMinor) * 205 * (1 - t.breakEvenLossBp / 10_000);
    expect(Math.abs(after - before)).toBeLessThan(25);
  });
  it("والخفضُ يلزمه بيعٌ أكثر، وسعرٌ لا يُبقي شيئاً لا جوابَ له", () => {
    expect(priceTrial({ priceMinor: 14_00, keepUnitMinor: 10_38, weeklyMilli: 205_000 }, -200)!.breakEvenLossBp).toBeLessThan(0);
    expect(priceTrial({ priceMinor: 4_00, keepUnitMinor: 1_00, weeklyMilli: 1_000 }, -200)).toBeNull();
  });
});
