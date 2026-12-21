import { describe, expect, it } from "vitest";
import { layoutColumns, type PdfGlyph } from "./pdf-layout";

/**
 * حارسُ عطبين وقعا فعلاً:
 *
 * ١. الترتيبُ من اليمين دائماً أخرج «Est. Trading Leaves Olive» — والأرقامُ سلمت فخفي العطب.
 * ٢. قطعةٌ لكلّ حرف (كوهي · زاكوباك): «ة و ه ق ل ا»، ولا حدَّ يُعرف بين عمودٍ وعمود.
 */

const H = 10;
/** كلماتٌ منفصلة في خانةٍ واحدة: بينها ربعُ ارتفاع الخطّ */
function words(y: number, texts: string[], x = 0, page = 1): PdfGlyph[] {
  return texts.map((text) => {
    const g = { text, x, y, width: text.length * 5, height: H, page };
    x += g.width + 2.5;
    return g;
  });
}
/** حروفٌ متلاصقة كما يكتبها بعضُ الأنظمة — من يسار الصفحة إلى يمينها */
function letters(y: number, visual: string, x = 0): PdfGlyph[] {
  return [...visual].map((text, i) => ({ text, x: x + i * 5, y, width: 5, height: H, page: 1 }));
}

describe("ترتيبُ الصفّ", () => {
  it("الإنجليزيّة تبقى بترتيبها", () =>
    expect(layoutColumns(words(700, ["Olive", "Leaves", "Trading", "Est."]))).toBe("Olive Leaves Trading Est."));

  it("والعربيّة تُعكَس إلى ترتيبها المنطقيّ", () =>
    expect(layoutColumns(words(700, ["للتجارة", "الزيتون", "أوراق", "مؤسسة"]))).toBe("مؤسسة أوراق الزيتون للتجارة"));

  it("والصفُّ ثنائيُّ اللغة يصحّ طرفاه معاً، كلٌّ في خانته", () =>
    expect(layoutColumns([...words(700, ["Seller:", "Olive", "Leaves"]), ...words(700, ["الزيتون", "أوراق", "مؤسسة"], 300)]))
      .toBe("Seller: Olive Leaves | مؤسسة أوراق الزيتون"));

  it("والعبارةُ اللاتينيّة داخل الاسم العربيّ تبقى بترتيبها", () =>
    expect(layoutColumns(words(700, ["Cold", "Brew", "قهوة"]))).toBe("قهوة Cold Brew"));

  it("أشكالُ العرض تُوحَّد فيلتقي الاسم بنفسه", () =>
    expect(layoutColumns(words(700, ["ﻣﺆﺳﺴﺔ"]))).toBe("مؤسسة"));
});

describe("الأعمدة", () => {
  it("فراغٌ واسعٌ حدُّ عمود، والمسافةُ بين كلمتين ليست كذلك", () =>
    expect(layoutColumns([...words(700, ["2.00"]), ...words(700, ["45.00"], 100), ...words(700, ["أثيوبي", "بن"], 200)]))
      .toBe("2.00 | 45.00 | بن أثيوبي"));

  it("الكلمةُ المكتوبةُ حرفاً حرفاً تلتحم وتستقيم", () =>
    expect(layoutColumns([...letters(700, "1794.00"), ...letters(700, "ةوهق", 200)])).toBe("1794.00 | قهوة"));

  it("والقوسان حول المدفوع يبقيان حوله لا حول العملة", () => {
    /* «بيكوف»: القوسُ الأيسر ملتصقٌ بالعملة، والأيمنُ في قطعة الرقم */
    expect(layoutColumns([...letters(700, "س.ر("), ...words(700, ["900.00)"], 22.5)])).toBe("(900.00) ر.س");
    expect(layoutColumns(words(700, ["(", "10.00", ")", "تويست"]))).toBe("تويست (10.00)");
  });

  it("وحول الكلمة العربيّة يستقيمان", () =>
    expect(layoutColumns([...letters(700, "(ةدج)"), ...words(700, ["فرع"], 30)])).toBe("فرع (جدة)"));

  it("والرقمُ الملتصق بكلمةٍ عربيّة لا تنقلب خاناتُه", () =>
    expect(layoutColumns(letters(700, "250مارج"))).toBe("جرام250"));
});

describe("الصفوف والصفحات", () => {
  it("تنزل من الأعلى — محورُ الصفحة يصعد والقراءةُ تنزل", () =>
    expect(layoutColumns([...words(600, ["تحت"]), ...words(700, ["فوق"])])).toBe("فوق\nتحت"));
  it("والصفحاتُ بترتيبها", () =>
    expect(layoutColumns([...words(700, ["ثانية"], 0, 2), ...words(700, ["أولى"])])).toBe("أولى\nثانية"));
  it("والمتقاربتان رأسيّاً صفٌّ واحد", () =>
    expect(layoutColumns([...words(700, ["ب"]), ...words(701.5, ["أ"], 7.5)])).toBe("أ ب"));
});
