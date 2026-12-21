import { describe, expect, it } from "vitest";
import { normalizeItem } from "@/lib/items";
import { findNameMisreads, findPriceContradictions, findQtySuspects, namesNear, type ReviewLine, type SupplierItem } from "./line-review";

const item = (id: string, supplierId: string, name: string, state: SupplierItem["state"], prices: number[]): SupplierItem =>
  ({ id, supplierId, key: normalizeItem(name), name, state, unitPricesMinor: prices });

describe("findNameMisreads — صيغةٌ لم تُربَط لصنفٍ معروف عند المورّد نفسه (من الإنتاج، ٣ ديسمبر ٢٠٢٦)", () => {
  it("«بنسوم طرة» هي «بن سومطرة»: الحروفُ نفسها والفراغُ في غير موضعه", () => {
    const out = findNameMisreads([
      item("a", "west", "بنسوم طرة", "OPEN", [9000]),
      item("b", "west", "بن سومطرة", "LINKED", [9000]),
    ]);
    expect(out.map((m) => [m.item.id, m.known.id, m.reason])).toEqual([["a", "b", "SPACING"]]);
  });

  it("زاكوباك ٣٩٣٩: عددُ الكرتون سقط من الاسم، والقرارُ القديم يُقترح لكلّ صيغة", () => {
    const out = findNameMisreads([
      item("a", "zk", "اتو كات", "OPEN", []),
      item("b", "zk", "اتوكات 6*1", "NOT_STOCK", [6500, 6200]),
      item("c", "zk", "نا بكن ( 30*30 ) 40*50", "OPEN", [5800]),
      item("d", "zk", "(نابكن 30*30 )50*40", "NOT_STOCK", [6500]),
      item("e", "zk", "كاسات عصير 12", "OPEN", []),
      item("f", "zk", "كاسات عصير 12 1000", "LINKED", [18000]),
      item("g", "zk", "أكياس نفايات مقاس 30", "OPEN", []),
      item("h", "zk", "أكياس نفايات مقاس 55 10كيلو", "NOT_STOCK", [4800]),
    ]);
    expect(out.map((m) => [m.item.id, m.known.id, m.reason])).toEqual([["a", "b", "LETTERS"], ["c", "d", "LETTERS"], ["e", "f", "LETTERS"]]);
  });

  it("رمزُ صنف ZED يكفي وحده — «كلوب [ZFG0253] ساندوتش»", () => {
    const out = findNameMisreads([
      item("a", "zed", "كلوب [ZFG0253] ساندوتش [ZFG0253] Club Sandwiches.Z2", "OPEN", [800]),
      item("b", "zed", "[ZFG0253] Club Sandwiches.Z2", "LINKED", [800]),
      item("c", "zed", "[ZFG0238] Ceasar Wrap.Z2", "LINKED", [800]),
    ]);
    expect(out.map((m) => [m.known.id, m.reason])).toEqual([["b", "CODE"]]);
  });

  it("حرفٌ خاطئ والسعرُ نفسه: «ثاني/ثنائي» و«مغلفة/مغلقة» و«J1.75»", () => {
    const out = findNameMisreads([
      item("a", "zk", "حامل اكواب ثاني تعبئة 250", "OPEN", [4000]),
      item("b", "zk", "حامل اكواب ثنائي تعبئة 250", "LINKED", [4000, 3800]),
      item("c", "zk", "1000 سبورت مغلفة", "OPEN", [8200]),
      item("d", "zk", "سبورت مغلقة 1000 حبة", "LINKED", [8500]),
      item("e", "nadec", "حليب قليل الدسم J1.75 لتر", "OPEN", [910]),
      item("f", "nadec", "حليب قليل الدسم 1.75 لتر", "LINKED", [910]),
    ]);
    expect(out.map((m) => [m.item.id, m.known.id, m.reason])).toEqual([
      ["a", "b", "NAME_AND_PRICE"], ["c", "d", "NAME_AND_PRICE"], ["e", "f", "NAME_AND_PRICE"],
    ]);
  });

  it("الصيغةُ ترث «ليس مخزوناً» من أصلها: «أكياس نفايات مقاس 30» — لا مقاس 55", () => {
    const out = findNameMisreads([
      item("a", "zk", "أكياس نفايات مقاس 30", "OPEN", [4700]),
      item("b", "zk", "أكياس نفايات مقاس 30 10كيلو", "NOT_STOCK", [4800]),
      item("c", "zk", "أكياس نفايات مقاس 55 10كيلو", "NOT_STOCK", [4800]),
    ]);
    expect(out.map((m) => [m.known.id, m.reason])).toEqual([["b", "NAME_AND_PRICE"]]);
  });

  it("السعرُ وحده لا يكفي، والاسمُ القريب بسعرٍ آخر لا يكفي، ومورّدٌ آخر لا يُقارَن", () => {
    expect(findNameMisreads([
      item("a", "lab", "BUNN Coffee Filter Paper Medium Size", "OPEN", [12000]),
      item("b", "lab", "Alpro Barista Coconut Milk 1L", "LINKED", [12000]),
      item("c", "zk", "كاسات 8 اونز ابيض دبل", "OPEN", [8000]),
      item("d", "zk", "كاسات 8 اونز ابيض", "LINKED", [30000]),
      item("e", "other", "بنسوم طرة", "OPEN", [9000]),
      item("f", "west", "بن سومطرة", "LINKED", [9000]),
    ])).toEqual([]);
  });

  it("المقرَّرُ لا يُقترح له، وأصلان متساويان بقرارين مختلفين يُتركان لصاحبهما", () => {
    expect(findNameMisreads([
      item("a", "s", "بن سومطرة", "LINKED", [9000]),
      item("b", "s", "بنسومطرة", "NOT_STOCK", [9000]),
    ])).toEqual([]);
    expect(findNameMisreads([
      item("a", "s", "بن سوم طرة", "OPEN", [9000]),
      item("b", "s", "بن سومطرة", "LINKED", [9000]),
      item("c", "s", "بنسومطرة", "NOT_STOCK", [9000]),
    ])).toEqual([]);
  });

  it("«عنب» ليست «عنبر» بالحرف وحده، و«مقاس 30» ليست «مقاس 55»", () => {
    expect(namesNear(normalizeItem("عنب"), normalizeItem("عنبر"))).toBe(false);
    expect(namesNear(normalizeItem("أكياس نفايات مقاس 30"), normalizeItem("أكياس نفايات مقاس 55 10كيلو"))).toBe(false);
  });
});

const KG = (id: string, o: Partial<ReviewLine> & { qty: number; unit: number; total?: number; grams?: number }): ReviewLine => ({
  id, supplierId: o.supplierId ?? "kohi", supplierItemId: o.supplierItemId ?? `sp-${id}`, productId: o.productId ?? "brazil",
  qtyMilli: o.qty * 1000, unitMinor: o.unit, totalMinor: o.total ?? o.qty * o.unit,
  listUnitMinor: o.listUnitMinor ?? null, pricingBasis: o.pricingBasis ?? "CONSISTENT",
  packSizeMilli: 1000, contentMilli: (o.grams ?? 1000) * 1000, contentUnit: "G",
});

describe("findQtySuspects — كمّيّةٌ أو عبوةٌ لا يصدّقها تاريخ الصنف (من الإنتاج)", () => {
  it("كوهي «Brazil Chocolate» ١ × ٢٩٠ والمعتاد ٥ × ١٤٥: الأرجح ٢ × ١٤٥", () => {
    const out = findQtySuspects([
      KG("a", { qty: 5, unit: 14500 }), KG("b", { qty: 5, unit: 14500 }), KG("c", { qty: 5, unit: 14500 }),
      KG("x", { qty: 1, unit: 29000 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].line.id).toBe("x");
    expect(out[0].ratio).toBeCloseTo(2);
    expect(out[0].proposal).toEqual({ kind: "QTY", qtyMilli: 2000, unitMinor: 14500 });
  });

  it("المحمصة الغربية «كولوميب عنب ارياع» عبوتُه ٢٥٠ جم وسعرُه سعرُ الكيلو: العبوةُ هي الخطأ", () => {
    const g = { supplierId: "west", productId: "grapes" };
    const out = findQtySuspects([
      KG("a", { ...g, qty: 5, unit: 15500 }), KG("b", { ...g, qty: 5, unit: 15500 }), KG("c", { ...g, qty: 5, unit: 16000 }),
      KG("x", { ...g, qty: 2, unit: 16000, grams: 250 }),
    ]);
    expect(out.map((s) => [s.line.id, s.proposal])).toEqual([["x", { kind: "PACK", packSizeMilli: 1000, contentMilli: 1_000_000, contentUnit: "G" }]]);
  });

  it("لا اقتراحَ بلا دليل: غاناش «٤ × ١٠» والمعتاد ١٠٠ — يُقارَن بالورقة", () => {
    const g = { supplierId: "ganache", productId: "madrid" };
    const out = findQtySuspects([
      KG("a", { ...g, qty: 4, unit: 10000 }), KG("b", { ...g, qty: 3, unit: 10000 }), KG("c", { ...g, qty: 2, unit: 10000 }),
      KG("x", { ...g, qty: 4, unit: 1000 }),
    ]);
    expect(out.map((s) => [s.line.id, s.proposal])).toEqual([["x", null]]);
  });

  it("خصمُ أفال الدائم (١٤٠ ← ٧٧) سعرُه: المدفوعُ هو ما يُقاس لا سعرُ القائمة", () => {
    const g = { supplierId: "afal", productId: "blend", pricingBasis: "DISCOUNTED", listUnitMinor: 14000 };
    const out = findQtySuspects([
      KG("a", { ...g, qty: 5, unit: 7700 }), KG("b", { ...g, qty: 5, unit: 7700 }), KG("c", { ...g, qty: 5, unit: 7700 }),
      KG("x", { supplierId: "west", productId: "blend", qty: 3, unit: 7000 }),
    ]);
    expect(out).toEqual([]);
  });

  it("بندٌ يوافق سعرَ مورّده لا يُسأل عن كمّيّته — يُسأل عن ربطه (محمصة أطلس ١٠٠ والمعتاد ٢٠٤)", () => {
    const lines = [
      KG("a", { supplierId: "afal", productId: "decaf", qty: 5, unit: 20400 }),
      KG("b", { supplierId: "afal", productId: "decaf", qty: 5, unit: 20400 }),
      KG("c", { supplierId: "kohi", productId: "decaf", qty: 2, unit: 20000 }),
      KG("x", { supplierId: "atlas", productId: "decaf", qty: 5, unit: 10000 }),
      KG("y", { supplierId: "atlas", productId: "decaf", qty: 5, unit: 10000 }),
    ];
    expect(findQtySuspects(lines)).toEqual([]);
    const c = findPriceContradictions(lines);
    expect(c.map((x) => [x.supplierId, Math.round(x.ratio * 100) / 100, x.lines.map((l) => l.id)])).toEqual([["atlas", 0.5, ["x", "y"]]]);
  });

  it("الخصمُ الحقيقيّ يُقاس بسعر القائمة فلا يُسأل عنه، والمجهولُ لا يُقاس", () => {
    const out = findQtySuspects([
      KG("a", { qty: 4, unit: 10000 }), KG("b", { qty: 3, unit: 10000 }), KG("c", { qty: 2, unit: 10000 }),
      KG("d", { qty: 4, unit: 5000, pricingBasis: "DISCOUNTED", listUnitMinor: 10000 }),
      KG("e", { qty: 4, unit: 5000, pricingBasis: "DISCOUNTED" }),
      { ...KG("f", { qty: 1, unit: 30000 }), qtyMilli: null, pricingBasis: "QTY_UNREAD" },
    ]);
    expect(out).toEqual([]);
  });

  it("كوهي «Colombia Natural ١ × ٧٠٠» وبندُها الآخر عندها ٥ × ١٠٠: بندٌ واحدٌ من مورّده يكفي — الأرجح ٧ × ١٠٠", () => {
    const g = { supplierId: "kohi", productId: "natural" };
    const out = findQtySuspects([KG("a", { ...g, qty: 5, unit: 10000 }), KG("x", { ...g, qty: 1, unit: 70000 })]);
    expect(out.map((s) => [s.line.id, s.proposal])).toEqual([["x", { kind: "QTY", qtyMilli: 7000, unitMinor: 10000 }]]);
  });

  it("بلا بندٍ لمورّده وأقلّ من ثلاثةٍ عند غيره لا يُحكم، وما في حدود ١٫٨ ضعفاً تحرّكُ سعر", () => {
    expect(findQtySuspects([KG("a", { qty: 5, unit: 14500, supplierId: "other" }), KG("b", { qty: 5, unit: 14500, supplierId: "other" }), KG("x", { qty: 1, unit: 29000 })])).toEqual([]);
    expect(findQtySuspects([
      KG("a", { qty: 5, unit: 14500 }), KG("b", { qty: 5, unit: 14500 }), KG("c", { qty: 5, unit: 14500 }), KG("x", { qty: 5, unit: 20000 }),
    ])).toEqual([]);
  });

  it("ربعُ الكيلو إن عُرف سعرُه عند مورّده فالكمّيّةُ هي الخطأ لا العبوة: «٢ × ١٦٠» ← «٨ × ٤٠»", () => {
    const g = { supplierId: "west", productId: "grapes" };
    const out = findQtySuspects([
      KG("a", { ...g, qty: 5, unit: 15500 }), KG("b", { ...g, qty: 5, unit: 15500 }), KG("c", { ...g, qty: 5, unit: 16000 }),
      KG("x", { ...g, qty: 2, unit: 16000, grams: 250, supplierItemId: "quarters" }),
      KG("y", { ...g, qty: 8, unit: 4000, grams: 250, supplierItemId: "quarters" }),
    ]);
    expect(out.map((s) => [s.line.id, s.proposal])).toEqual([["x", { kind: "QTY", qtyMilli: 8000, unitMinor: 4000 }]]);
  });

  it("عبوةُ الربط لا تُقترح إن صحّ بندٌ آخرُ لصنف المورّد نفسه — تُفسده", () => {
    const g = { supplierId: "west", productId: "grapes" };
    const out = findQtySuspects([
      KG("a", { ...g, qty: 5, unit: 15500 }), KG("b", { ...g, qty: 5, unit: 15500 }), KG("c", { ...g, qty: 5, unit: 16000 }),
      KG("x", { ...g, qty: 2, unit: 16000, grams: 250, supplierItemId: "quarters" }),
      KG("y", { ...g, qty: 8, unit: 4000, grams: 250, supplierItemId: "quarters", supplierId: "other" }),
    ]);
    expect(out.map((s) => [s.line.id, s.proposal])).toEqual([["x", null]]);
  });
});
