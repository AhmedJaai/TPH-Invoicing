import { describe, expect, it } from "vitest";
import { describe as describeFilters, filterChips, hasFilters, linkTo, parseFilters, queryAmountMinor } from "./invoice-filter";

describe("parseFilters", () => {
  it("الفراغ ينتج الصفحة الأولى بلا ترشيح", () => {
    const f = parseFilters({});
    expect(f.page).toBe(1);
    expect(hasFilters(f)).toBe(false);
  });

  it("ترفض قيمة ليست من القائمة", () => {
    expect(parseFilters({ tax: "WHATEVER" }).tax).toBeUndefined();
    expect(parseFilters({ paid: "MAYBE" }).paid).toBeUndefined();
  });

  it("ترفض شهراً غير صالح", () => {
    expect(parseFilters({ month: "2026-8" }).month).toBeUndefined();
    expect(parseFilters({ month: "2026-08" }).month).toBe("2026-08");
  });

  it("الصفحة لا تكون صفراً ولا سالبة ولا كسراً", () => {
    expect(parseFilters({ page: "0" }).page).toBe(1);
    expect(parseFilters({ page: "-3" }).page).toBe(1);
    expect(parseFilters({ page: "abc" }).page).toBe(1);
    expect(parseFilters({ page: "2.7" }).page).toBe(2);
  });

  it("الأعلام تقرأ من «1» وحدها", () => {
    expect(parseFilters({ noLines: "1" }).noLines).toBe(true);
    expect(parseFilters({ noLines: "true" }).noLines).toBe(false);
  });
});

describe("linkTo", () => {
  it("يبني رابطاً نظيفاً بلا ترشيح", () => {
    expect(linkTo(parseFilters({}), {})).toBe("/purchases/invoices");
  });

  it("يحفظ ما كان ويضيف الجديد", () => {
    const f = parseFilters({ month: "2026-08" });
    expect(linkTo(f, { tax: "INVALID" })).toBe("/purchases/invoices?month=2026-08&tax=INVALID");
  });

  it("يزيل المرشّح حين يمرّر undefined", () => {
    const f = parseFilters({ month: "2026-08", tax: "INVALID" });
    expect(linkTo(f, { tax: undefined })).toBe("/purchases/invoices?month=2026-08");
  });

  it("التعديل يعيد إلى الصفحة الأولى", () => {
    const f = parseFilters({ page: "5", tax: "INVALID" });
    expect(linkTo(f, { tax: "VALID" })).not.toContain("page");
  });

  it("الصفحة تذكر حين تطلب صراحةً", () => {
    expect(linkTo(parseFilters({}), { page: 3 })).toBe("/purchases/invoices?page=3");
  });
});

describe("describe", () => {
  it("تقول ما يعرض لا اسم الصفحة", () => {
    expect(describeFilters(parseFilters({}))).toBe("كل الفواتير");
    expect(describeFilters(parseFilters({ tax: "INVALID" }))).toBe("بياناتها الضريبية ناقصة");
    expect(describeFilters(parseFilters({ tax: "INVALID", month: "2026-08" })))
      .toBe("بياناتها الضريبية ناقصة · في 2026-08");
    expect(describeFilters(parseFilters({ overdue: "1" }))).toContain("60");
    expect(describeFilters(parseFilters({ supplier: "Loreva" }), "لوريفا كيك")).toBe("من لوريفا كيك");
    expect(describeFilters(parseFilters({ supplier: "Loreva" }))).toBe("من Loreva");
  });
});

describe("مرشّح الأصول الثابتة", () => {
  it("يقرأ من الرابط ويكتب فيه ويوصف", () => {
    const f = parseFilters({ asset: "1", month: "2026-09" });
    expect(f.fixedAsset).toBe(true);
    expect(linkTo(f, {})).toBe("/purchases/invoices?month=2026-09&asset=1");
    expect(linkTo(f, { fixedAsset: false })).toBe("/purchases/invoices?month=2026-09");
    expect(hasFilters(parseFilters({ asset: "1" }))).toBe(true);
    expect(describeFilters(parseFilters({ asset: "1" }))).toContain("أصول ثابتة");
    expect(parseFilters({ asset: "yes" }).fixedAsset).toBe(false);
  });
});


describe("من الكشف بلا ملف", () => {
  it("يُقرأ من الرابط ويُكتب فيه ويُقال بجملة", () => {
    const f = parseFilters({ noFile: "1", supplier: "HungryMan" });
    expect(f.noFile).toBe(true);
    expect(hasFilters(f)).toBe(true);
    expect(linkTo(f, {})).toContain("noFile=1");
    expect(describeFilters(f, "هنقري مان")).toContain("من كشف المورّد بلا ملف");
  });
});

describe("البحث والترتيب في كلّ الفواتير", () => {
  it("يُقرأ النصّ ويُكتب في الرابط ويُعدّ ترشيحاً، والترتيبُ ليس ترشيحاً", () => {
    const f = parseFilters({ q: "  Ganache ", sort: "amount" });
    expect(f.q).toBe("Ganache");
    expect(f.sort).toBe("amount");
    expect(linkTo(f, {})).toBe("/purchases/invoices?q=Ganache&sort=amount");
    expect(hasFilters(f)).toBe(true);
    expect(hasFilters(parseFilters({ sort: "oldest" }))).toBe(false);
    expect(parseFilters({ sort: "random" }).sort).toBeUndefined();
    expect(describeFilters(f)).toContain("«Ganache»");
  });

  it("المبلغُ يُقرأ هللاتٍ بالضبط، وما ليس مبلغاً لا يُقرأ", () => {
    expect(queryAmountMinor("303.6")).toBe(30360);
    expect(queryAmountMinor("1,500.75")).toBe(150075);
    expect(queryAmountMinor("CIV-0089")).toBeNull();
    expect(queryAmountMinor("0")).toBeNull();
    expect(queryAmountMinor(undefined)).toBeNull();
  });

  it("كلُّ رقاقةٍ تُزيل مرشِّحها وحده", () => {
    const f = parseFilters({ q: "303.60", supplier: "ganache", month: "2026-11", paid: "OPEN" });
    const chips = filterChips(f, "Ganache Co");
    expect(chips.map((c) => c.key)).toEqual(["q", "supplier", "month", "paid"]);
    expect(chips[0].label).toBe("المبلغ 303.60");
    expect(chips[1].removeHref).toBe("/purchases/invoices?month=2026-11&paid=OPEN&q=303.60");
    expect(filterChips(parseFilters({}))).toEqual([]);
  });
});
