import { describe, expect, it } from "vitest";
import { itemIdentifier, nameLines, wordLikeness, type CatalogItem } from "./item-identity";

const item = (name: string, unitPricesMinor: number[] = [], forms: string[] = [], invoices = 3): CatalogItem => ({ name, forms, unitPricesMinor, invoices });

/** اسمُ الصنف الذي عُرف به السطر، أو `null` */
function recognised(catalog: CatalogItem[], description: string, more: { unitMinor?: number; claimed?: string } = {}): string | null {
  const claimed = more.claimed === undefined ? null : catalog.findIndex((c) => c.name === more.claimed);
  const found = itemIdentifier(catalog)({ description, unitMinor: more.unitMinor ?? null, claimed });
  return found ? catalog[found.index].name : null;
}

describe("شبهُ الكلمتين بشكل حروفهما", () => {
  it("ما ضاع نقطُه أقربُ ممّا تبدّل حرفُه", () => {
    expect(wordLikeness("كرامبل", "كراميل")).toBeGreaterThan(wordLikeness("كرامبل", "كراسبل"));
    expect(wordLikeness("البرتزل", "الربتزل")).toBeGreaterThan(0.85);
  });
  it("والرقمُ لا يُشبه الرقم", () => expect(wordLikeness("100", "700")).toBe(0));
});

describe("هو نفسُه وإن اختلفت كتابتُه", () => {
  it("ترتيبُ الكلمات، والرمزُ المكرَّر، والياءُ الفارسيّة، والرقمُ الملصق", () => {
    expect(recognised([item("سيزر راب [ZFG0238] Ceasar Wrap.Z2")], "[ZFG0238] سيزر راب [ZFG0238] Ceasar Wrap.Z2")).toBe("سيزر راب [ZFG0238] Ceasar Wrap.Z2");
    expect(recognised([item("أكياس نفايات مقاس 30 10كيلو"), item("أكياس نفايات مقاس 55 10كيلو")], "أكیاس نفایات مقاس 10 30كیلو")).toBe("أكياس نفايات مقاس 30 10كيلو");
    expect(recognised([item("اوسكا 24*330مل زجاج-عادي-كرتون"), item("اوسكا 24*330مل زجاج-فوار-كرتون")], "اوسكا330*24مل زجاج-فوار-كرتون")).toBe("اوسكا 24*330مل زجاج-فوار-كرتون");
  });

  it("اسمٌ بلغتين قُرئ نصفُه", () =>
    expect(recognised([item("Coffee Lid 12Oz 90mm Black / غطا 12 اونز 90 ملم اسود"), item("Coffee Cup 8Oz White / كوب 8 اونز ابيض")], "غطا 12 اونز 90 ملم اسود")).toBe("Coffee Lid 12Oz 90mm Black / غطا 12 اونز 90 ملم اسود"));

  it("حروفٌ قلبها ترميزُ الملفّ أو بهت نقطُها", () => {
    const bakery = [item("تشيز كيك البرتزل صينية"), item("تشيز كيك مدريد صينية"), item("ترافل مانجو قطعة")];
    expect(recognised(bakery, "تشيز كيك الربتزل صينية")).toBe("تشيز كيك البرتزل صينية");
    expect(recognised(bakery, "تشيز كيك مدربد صينيه")).toBe("تشيز كيك مدريد صينية");
  });

  it("وصيغةٌ أقرّها إنسان", () =>
    expect(recognised([item("كولومبي عنب", [15500], ["عنب"]), item("برازيلي")], "عنب", { unitMinor: 15500 })).toBe("كولومبي عنب"));
});

describe("وليس هو وإن تشابها", () => {
  const syrups = [item("نكهة جيفارد خوخ 1 لتر", [4800]), item("نكهة جيفارد فانيلا 1 لتر", [4800])];
  it("نكهةٌ أخرى بالسعر نفسه — ولو أشار إليها النموذج", () => {
    expect(recognised(syrups, "نكهة جيفارد كراميل 1 لتر", { unitMinor: 4800 })).toBeNull();
    expect(recognised(syrups, "نكهة جيفارد كراميل 1 لتر", { unitMinor: 4800, claimed: "نكهة جيفارد خوخ 1 لتر" })).toBeNull();
  });
  it("مقاسٌ أو وزنٌ أو رمزٌ آخر", () => {
    expect(recognised([item("بن كولمبي 250 جرام")], "بن كولمبي 1000 جرام", { claimed: "بن كولمبي 250 جرام" })).toBeNull();
    expect(recognised([item("كاسات 8 اونز ابيض")], "كاسات 12 اونز ابيض", { claimed: "كاسات 8 اونز ابيض" })).toBeNull();
    expect(recognised([item("كلوب [ZFG0253]")], "كلوب [ZFG0254]", { claimed: "كلوب [ZFG0253]" })).toBeNull();
  });
  it("كاملُ الدسم وقليلُه: حرفان لاتينيّان يسمّيان", () => {
    expect(recognised([item("MLK FF 1.75L", [910])], "MLK LF 1.75L", { unitMinor: 910, claimed: "MLK FF 1.75L" })).toBeNull();
  });
  it("كلمةٌ قصيرة بحرفٍ آخر: موز ولوز، وأحمر وأخضر", () => {
    expect(recognised([item("حليب لوز 1 لتر", [1500])], "حليب موز 1 لتر", { unitMinor: 1500, claimed: "حليب لوز 1 لتر" })).toBeNull();
    expect(recognised([item("كاسات ورق احمر", [1500])], "كاسات ورق اخضر", { unitMinor: 1500, claimed: "كاسات ورق احمر" })).toBeNull();
  });
  it("حبّةٌ وكرتونٌ باسمٍ واحد: السعرُ يقول أيُّهما", () => {
    const oat = [item("Oatly Oat Milk 1L / حليب شوفان اوتلي 1 لتر", [7826]), item("حليب شوفان اوتلي حبة / Oatly Oat Milk 1L", [1391, 1304])];
    expect(recognised(oat, "حليب شوفان اوتلي 1ل Oatly Oat Milk 1L", { unitMinor: 1304 })).toBe(oat[1].name);
    expect(recognised(oat, "حليب شوفان اوتلي 1ل Oatly Oat Milk 1L", { unitMinor: 7826 })).toBe(oat[0].name);
  });
  it("ولا يُختار بين محتملَين", () =>
    expect(recognised([item("شراب كراميل"), item("شراب كراميل مملح")], "شراب كرامل")).not.toBe("شراب كراميل مملح"));
  it("والفارغُ لا يُعرف", () => expect(recognised([item("بن")], "")).toBeNull());
});

describe("إشارةُ النموذج شاهدٌ لا حكم", () => {
  const roaster = [item("بلاك نايت - كولومبيا ديكاف 250 جرام", [5130]), item("بلاك نايت - اثيوبيا 250 جرام", [4800])];
  it("تُقبل على اسمٍ مشوّهٍ إن صدّقها السعرُ والشكل", () =>
    expect(recognised(roaster, "بلاب نابت - لوميا ديكاف", { unitMinor: 5130, claimed: roaster[0].name })).toBe(roaster[0].name));
  it("وتُردّ إن كان غيرُه أقربَ بفارق", () =>
    expect(recognised(roaster, "بلاك نايت - اثيوبيا 250 جرام", { claimed: roaster[0].name })).toBe(roaster[1].name));
  it("وتُردّ إن زادت الورقةُ كلمةً أو اختلف المقاس ولم يشهد السعر — وتُقبل إن شهد", () => {
    const sticker = item("طباعة لاصق", [4700]);
    expect(recognised([sticker], "طباعة لاصق يوفي", { claimed: sticker.name, unitMinor: 4000 })).toBeNull();
    const carton = item("Alpro Barista Coconut Milk 8x1L / ألبرو باريستا حليب جوز الهند 1 لتر", [11652]);
    expect(recognised([carton], "Alpro Barista Coconut Milk 1L / البرو باريستا حليب جوز الهند 1 لتر", { claimed: carton.name, unitMinor: 19800 })).toBeNull();
    expect(recognised([carton], "Alpro Barista Coconut Milk 1L / البرو باريستا حليب جوز الهند 1 لتر", { claimed: carton.name, unitMinor: 11652 })).toBe(carton.name);
  });

  it("وتُردّ إن لم يشبهه في شيء", () =>
    expect(recognised([item("شاحن طاولة", [900])], "حليب طازج", { unitMinor: 900, claimed: "شاحن طاولة" })).toBeNull());
});

describe("بنودُ الفاتورة", () => {
  const line = (description: string, knownItem = "", quantity = "1", lineTotal = "10.00") => ({ description, knownItem, quantity, lineTotal });

  it("يُكتب باسم الصنف، ويبقى ما طُبع لمن يراجع، ولا يبقى رقمُ القائمة", () =>
    expect(nameLines([line("تشيز كيك الربتزل", "2")], [item("كوكيز"), item("تشيز كيك البرتزل")]))
      .toEqual([{ description: "تشيز كيك البرتزل", printed: "تشيز كيك الربتزل", quantity: "1", lineTotal: "10.00" }]));

  it("والجديدُ كما طُبع بحروفٍ عربيّة", () =>
    expect(nameLines([line("أكیاس نفایات")], [])).toEqual([{ description: "أكياس نفايات", quantity: "1", lineTotal: "10.00" }]));

  it("وما كُتب باسم صنفٍ قائم ليس جديداً وإن خالفه السعر", () =>
    expect(nameLines([line("سكر ابيض")], [item("سكر ابيض", [9000])])[0].newItem).toBeUndefined());

  it("ومن لم يُعرف بين أصناف مورّدٍ نعرفه جديدٌ يُنظر في اسمه", () => {
    const [known, fresh] = nameLines([line("سكر ابيض"), line("شوكولاتة داكنة")], [item("سكر ابيض")]);
    expect(known.newItem).toBeUndefined();
    expect(fresh.newItem).toBe(true);
  });

  it("ورقمٌ خارجَ القائمة لا يعني شيئاً", () =>
    expect(nameLines([line("موز", "7")], [item("كوكيز")])[0]).toMatchObject({ description: "موز" }));

  it("سطران مختلفان لا يصيران صنفاً واحداً: يأخذه أقربُهما", () => {
    const names = nameLines([line("بسكويت لوتس محشي كريمة", "1"), line("بسكويت لوتس", "1")], [item("بسكويت لوتس")]).map((l) => l.description);
    expect(names).toEqual(["بسكويت لوتس محشي كريمة", "بسكويت لوتس"]);
  });

  it("والصنفُ نفسُه مكرَّراً بالاسم نفسه يُعرف في السطرين", () =>
    expect(nameLines([line("كريمه الخفق"), line("كريمه الخفق")], [item("كريمة الخفق المراعي", [1000], ["كريمة الخفق"])]).map((l) => l.description))
      .toEqual(["كريمة الخفق المراعي", "كريمة الخفق المراعي"]));
});
