import { describe, expect, it } from "vitest";
import { ITEM_KINDS, ITEM_KIND_LABEL, isItemKind, itemKindEffect, suggestItemKind } from "./item-kind";

describe("ما هو هذا الصنف؟", () => {
  it("كلُّ نوعٍ له اسمٌ وأثرٌ يُقالان، وقيمةٌ مجهولة ليست نوعاً", () => {
    for (const k of ITEM_KINDS) {
      expect(isItemKind(k)).toBe(true);
      expect(ITEM_KIND_LABEL[k]).toBeTruthy();
      expect(itemKindEffect(k)).toBeTruthy();
    }
    expect(isItemKind("LUNCH")).toBe(false);
    expect(isItemKind(null)).toBe(false);
    expect(itemKindEffect("ASSET")).toContain("خارج");
    expect(itemKindEffect("SUPPLIES")).toContain("مصروف تشغيل");
  });

  it.each([
    ["أكياس نفايات مقاس 55 10كيلو", "SUPPLIES"],
    ["نابكن (50*30) 30*40", "SUPPLIES"],
    ["Cafetto Espresso Clean Powder 1K", "SUPPLIES"],
    ["اسود يشفين تعبئة 70 L قفازات", "SUPPLIES"],
    ["ميزان رقمي دقيق لتحضير القهوة", "TOOL"],
    ["Coffee Bean Scale", "TOOL"],
    ["كفلات ربلة قروب هيد 8 ملم E61", "UPKEEP"],
    ["نباتات داخلية", "UPKEEP"],
    ["رسوم توصيل", "GOODS"],
    ["اشتراك سنوي", "SERVICE"],
  ] as const)("«%s» يُقترح %s", (name, kind) => expect(suggestItemKind(name)).toBe(kind));

  /* الاقتراحُ من كلمةٍ كاملة: بضاعةٌ تُجرد لا تُخرَج من تكلفتها بجزء كلمة */
  it.each(["حليب نباتي بالشوفان", "كاسات 12 اونز دبل ابيض 500", "بلند فيوجن 1 كجم", "سكر الاسرة 5 كيلو", "شراب الخوخ جيفارد 1 لتر"])(
    "«%s» لا كلمةَ تحسمه", (name) => expect(suggestItemKind(name)).toBeNull());
});
