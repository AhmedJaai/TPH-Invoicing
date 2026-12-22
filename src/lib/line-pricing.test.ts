import { describe, expect, it } from "vitest";
import { packQuantity, parseLineQuantity, reconcileInvoiceLines, resolveLinePricing, resolveReadLines, unitPriceCandidates, discountShares } from "./line-pricing";

const r = (quantity: number, unitPriceMinor: number | null, lineTotalMinor: number | null) =>
  resolveLinePricing({ quantity, unitPriceMinor, lineTotalMinor });

describe("resolveLinePricing", () => {
  it("الضرب المستقيم يترك كما هو", () => {
    const p = r(5, 8_400, 42_000)!;
    expect(p.basis).toBe("CONSISTENT");
    expect(p.effectiveUnitMinor).toBe(8_400);
    expect(p.discountMinor).toBe(0);
  });

  it("خصم أفال: عشر وحدات بسعر قائمة ١٤٠ وإجمالي ٨٨٥٫٥٠ ← الوحدة ٨٨٫٥٥", () => {
    const p = r(10, 14_000, 88_550)!;
    expect(p.basis).toBe("DISCOUNTED");
    expect(p.effectiveUnitMinor).toBe(8_855);
    expect(p.listUnitMinor).toBe(14_000);
    expect(p.discountMinor).toBe(51_450);
  });

  it("خصم كولومبيا: خمس وحدات ١٧٥ وإجمالي ٥٥٣٫٤٤ ← الوحدة ١١٠٫٦٩", () => {
    expect(r(5, 17_500, 55_344)!.effectiveUnitMinor).toBe(11_069);
  });

  it("خصم إثيوبيا: خمس عشرة وحدة ١٦٠ وإجمالي ١٥١٨ ← الوحدة ١٠١٫٢٠", () => {
    expect(r(15, 16_000, 151_800)!.effectiveUnitMinor).toBe(10_120);
  });

  it("زاكوباك: الإجمالي شامل الضريبة ← سعر الوحدة الصافي هو الصحيح", () => {
    const p = r(1, 6_500, 7_475)!;
    expect(p.basis).toBe("TOTAL_INCLUDES_VAT");
    expect(p.effectiveUnitMinor).toBe(6_500);
    expect(p.netTotalMinor).toBe(6_500);
    expect(p.discountMinor).toBe(0);
  });

  it("الإجمالي الشامل للضريبة مع كمية أكبر", () => {
    const p = r(2, 6_500, 14_950)!;
    expect(p.basis).toBe("TOTAL_INCLUDES_VAT");
    expect(p.effectiveUnitMinor).toBe(6_500);
    expect(p.netTotalMinor).toBe(13_000);
  });

  it("بلا إجمالي: يشتقّ من السعر والكمية", () => {
    const p = r(3, 5_000, null)!;
    expect(p.basis).toBe("DERIVED");
    expect(p.netTotalMinor).toBe(15_000);
    expect(p.effectiveUnitMinor).toBe(5_000);
  });

  it("بلا سعر وحدة: يشتقّ من الإجمالي والكمية", () => {
    const p = r(4, null, 20_000)!;
    expect(p.basis).toBe("DERIVED");
    expect(p.effectiveUnitMinor).toBe(5_000);
  });

  it("بلا سعر ولا إجمالي: لا يسجّل السطر إطلاقاً", () => {
    expect(r(3, null, null)).toBeNull();
  });

  it("الكمية صفراً أو سالبة تعامل واحدةً بدل القسمة على صفر", () => {
    const p = r(0, 5_000, 5_000)!;
    expect(p.effectiveUnitMinor).toBe(5_000);
    expect(Number.isFinite(p.effectiveUnitMinor)).toBe(true);
  });

  it("التعارض الذي لا تفسّره ضريبة ولا خصم يسم ولا يبتلع", () => {
    const p = r(2, 1_000, 9_000)!;
    expect(p.basis).toBe("INCONSISTENT");
    expect(p.effectiveUnitMinor).toBe(4_500);
  });

  it("فرق الهللات من التقريب لا يعدّ خصماً", () => {
    expect(r(3, 3_333, 9_999)!.basis).toBe("CONSISTENT");
    expect(r(7, 1_429, 10_000)!.basis).toBe("CONSISTENT");
  });
});

describe("reconcileInvoiceLines", () => {
  const mk = (unit: number, total: number) => ({
    effectiveUnitMinor: unit, netTotalMinor: total,
    listUnitMinor: null, discountMinor: 0, basis: "CONSISTENT" as const,
  });

  it("مجموع البنود يساوي الصافي ← تترك كما هي", () => {
    const r = reconcileInvoiceLines([mk(7_700, 115_500)], 115_500);
    expect(r.verdict).toBe("NET");
    expect(r.lines[0].effectiveUnitMinor).toBe(7_700);
  });

  it("أفال ٠٠٠٣٩: البنود شاملة الضريبة ← تردّ إلى الصافي", () => {
    // صافي الفاتورة ١٥٤٠٫٠٠ ومجموع بنودها ١٧٧١٫٠٠ = الصافي × ١٫١٥
    const r = reconcileInvoiceLines([mk(8_855, 88_550), mk(8_855, 88_550)], 154_000);
    expect(r.verdict).toBe("WAS_VAT_INCLUSIVE");
    expect(r.lines[0].effectiveUnitMinor).toBe(7_700);
    expect(r.lines[0].netTotalMinor).toBe(77_000);
  });

  it("«الارتفاع ١٥٪» يختفي حين تسوّى الفاتورتان بصافيهما", () => {
    const june17 = reconcileInvoiceLines([mk(7_700, 115_500)], 115_500);
    const june21 = reconcileInvoiceLines([mk(8_855, 88_550), mk(8_855, 88_550)], 154_000);
    expect(june21.lines[0].effectiveUnitMinor).toBe(june17.lines[0].effectiveUnitMinor);
  });

  it("سعر القائمة والخصم يردّان معاً", () => {
    const line = { effectiveUnitMinor: 8_855, netTotalMinor: 88_550, listUnitMinor: 16_100, discountMinor: 72_450, basis: "DISCOUNTED" as const };
    const r = reconcileInvoiceLines([line], 77_000);
    expect(r.verdict).toBe("WAS_VAT_INCLUSIVE");
    expect(r.lines[0].listUnitMinor).toBe(14_000);
    expect(r.lines[0].discountMinor).toBe(63_000);
    expect(r.lines[0].basis).toBe("DISCOUNTED");
  });

  it("بلا صاف معلوم لا يدّعى تحقّق", () => {
    expect(reconcileInvoiceLines([mk(100, 100)], null).verdict).toBe("UNVERIFIED");
    expect(reconcileInvoiceLines([mk(100, 100)], 0).verdict).toBe("UNVERIFIED");
  });

  it("المجموع الذي لا يوافق الصافي ولا الشامل يبقى غير محقّق ولا يعدّل", () => {
    const r = reconcileInvoiceLines([mk(100, 5_000)], 9_000);
    expect(r.verdict).toBe("UNVERIFIED");
    expect(r.lines[0].netTotalMinor).toBe(5_000);
  });

  it("بلا بنود لا شيء يسوّى", () => {
    expect(reconcileInvoiceLines([], 1_000).lines).toHaveLength(0);
  });
});

describe("parseLineQuantity — الكمّيّة كما كتبت، والمجهول ليس واحداً", () => {
  it("الأرقام العربيّة والفاصلة العشريّة", () => {
    expect(parseLineQuantity("٣")).toBe("3");
    expect(parseLineQuantity("٢٫٥")).toBe("2.5");
    expect(parseLineQuantity("2,5")).toBe("2.5");
    expect(parseLineQuantity("1,200")).toBe("1200");
    expect(parseLineQuantity("5 كيلو")).toBe("5");
  });
  it("ما لا يقرأ رقماً واحداً يبقى مجهولاً", () => {
    expect(parseLineQuantity(undefined)).toBeNull();
    expect(parseLineQuantity("")).toBeNull();
    expect(parseLineQuantity("0")).toBeNull();
    expect(parseLineQuantity("-2")).toBeNull();
    expect(parseLineQuantity("12 × 500")).toBeNull();
    expect(parseLineQuantity("كرتون")).toBeNull();
  });
});

describe("الكرتونُ مكانَ الحبّة — قراءاتُ نادك الحقيقيّة", () => {
  /* «حبّاتُ الكرتون 6» في خانة الكمّيّة، والمجموعُ شاملٌ الضريبة، وسعرُ الحبّة ٩٫١٠ */
  const read = (quantity: string, unitPrice: string, lineTotal: string, usual: number | null = null, subtotal: number | null = null) =>
    resolveReadLines([{ description: "MLK FF 1.75L", quantity, unitPrice, lineTotal }], subtotal, () => usual)[0];

  it("سعران في الخانة («54.60 / 9.10»): الأصغرُ للحبّة والكمّيّةُ من المجموع", () => {
    expect(unitPriceCandidates("54.60 / 9.10")).toEqual([5_460, 910]);
    expect(read("6", "54.60 / 9.10", "146.51")).toMatchObject({ qtyText: "14", effectiveUnitMinor: 910, netTotalMinor: 12_740, basis: "PACK_QTY" });
    expect(read("6", "54.60 / 9.10", "10.47")).toMatchObject({ qtyText: "1", effectiveUnitMinor: 910, netTotalMinor: 910 });
  });

  it("سعرُ الكرتون والكمّيّةُ حبّاتُه: الكرتون ÷ حبّاته سعرُ الحبّة", () => {
    expect(read("6", "54.60", "188.37")).toMatchObject({ qtyText: "18", effectiveUnitMinor: 910, basis: "PACK_QTY" });
    expect(read("6", "54.60", "136.50")).toMatchObject({ qtyText: "15", effectiveUnitMinor: 910, netTotalMinor: 13_650 });
    expect(read("6", "54.60", "10.47", 910)).toMatchObject({ qtyText: "1", effectiveUnitMinor: 910 });
  });

  it("سعرُ الحبّة والمجموعُ أكبر من الضرب: الكمّيّةُ هي الخطأ", () => {
    expect(read("6", "9.10", "156.98")).toMatchObject({ qtyText: "15", effectiveUnitMinor: 910, netTotalMinor: 13_650 });
  });

  it("بلا سعرٍ مقروء: بالسعر المعتاد للصنف وحده — وبلا معتادٍ يبقى كما كان", () => {
    expect(read("6", "", "156.98", 910)).toMatchObject({ qtyText: "15", effectiveUnitMinor: 910, basis: "PACK_QTY" });
    expect(read("6", "", "156.98", null)).toMatchObject({ qtyText: "6", basis: "DERIVED" });
    /* المجموعُ لا يقسم على المعتاد: لعلّ السعر تغيّر — لا يُخترع عدد */
    expect(read("6", "", "150.00", 910)).toMatchObject({ qtyText: "6", basis: "DERIVED" });
  });

  it("ما يستقيم بالكمّيّة المقروءة لا يُمسّ", () => {
    expect(read("6", "9.10", "54.60")).toMatchObject({ qtyText: "6", basis: "CONSISTENT" });
    expect(read("6", "54.60 / 9.10", "54.60")).toMatchObject({ qtyText: "6", effectiveUnitMinor: 910, basis: "CONSISTENT" });
  });

  it("الخصمُ الحقيقيّ لا يصير كرتوناً: عشرةٌ بمئة بخصم ١٠٪ تبقى عشرة", () => {
    expect(packQuantity(10, [10_000], 90_000, null)).toBeNull();
    const line = resolveReadLines([{ description: "بن", quantity: "10", unitPrice: "100", lineTotal: "900" }], null)[0];
    expect(line).toMatchObject({ qtyText: "10", basis: "DISCOUNTED" });
  });

  it("سعران لا يتضاعفان لا يُقرآن", () => {
    expect(unitPriceCandidates("54.60 / 9.00")).toEqual([]);
    expect(unitPriceCandidates("12 x 500")).toEqual([]);
  });
});

describe("الكرتونُ مكانَ الحبّة — ما بقي", () => {
  const read = (quantity: string, unitPrice: string, lineTotal: string, usual: number | null) =>
    resolveReadLines([{ description: "MLK LF 1.75L", quantity, unitPrice, lineTotal }], null, () => usual)[0];

  it("سعرُ الحبّة المعتاد والمجموعُ حبّةٌ بضريبتها: حبّةٌ لا خصمُ ٨٠٪", () => {
    expect(read("6", "9.10", "10.47", 910)).toMatchObject({ qtyText: "1", effectiveUnitMinor: 910, basis: "PACK_QTY" });
    /* بلا معتادٍ يُعرف لا يُحسم */
    expect(read("6", "9.10", "10.47", null).basis).toBe("DISCOUNTED");
    /* خصمٌ حقيقيّ عند مورّدٍ سعرُه المعتاد مئة لا يصير «تسعاً» */
    expect(packQuantity(10, [10_000], 90_000, 10_000)).toBeNull();
  });

  it("بلا سعرٍ والكمّيّةُ صحيحة: المعتادُ يحسم أنّ المجموعَ شاملٌ الضريبة", () => {
    expect(read("1", "", "10.47", 910)).toMatchObject({ qtyText: "1", effectiveUnitMinor: 910, netTotalMinor: 910, basis: "TOTAL_INCLUDES_VAT" });
  });
});

describe("الخصمُ الحقيقيّ عند مورّدٍ معروف السعر", () => {
  it("غاناش «4 × 100 = 200»: أربعٌ بنصف السعر لا حبّتان", () => {
    expect(packQuantity(4, [10_000], 20_000, 10_000)).toBeNull();
    const line = resolveReadLines([{ description: "Cheesecake Date Brulee L", quantity: "4.00", unitPrice: "100.00", lineTotal: "200.00" }], 59_600, () => 10_000)[0];
    expect(line).toMatchObject({ qtyText: "4", effectiveUnitMinor: 5_000, basis: "DISCOUNTED" });
  });
});

describe("سعرُ وحدةٍ بثلاث خانات", () => {
  it("لا يخلط أساسَ البنود: كلُّها تُقيَّد صافيةً ويساوي مجموعُها الصافي", () => {
    const lines = resolveReadLines([
      { description: "حليب جوز الهند", quantity: "1", unitPrice: "169.57", lineTotal: "195.01" },
      { description: "شراب خوخ", quantity: "1", unitPrice: "286.957", lineTotal: "330.00" },
    ], 45653);
    expect(lines.map((l) => l.netTotalMinor)).toEqual([16957, 28696]);
  });
});

describe("خصمٌ مطبوعٌ صفراً: نقصُ البند كمّيّةٌ قُرئت من اسم الصنف", () => {
  /* زاكوباك ٣٩٣٩ (٢٠ ديسمبر ٢٠٢٦): الأرقامُ كما قرأها النموذج، والفاتورةُ تطبع «الخصم 0.00» */
  const zakopak = [
    { description: "كيس ورق بني تعبئة", quantity: "200", unitPrice: "96.00", lineTotal: "96.00" },
    { description: "أكياس نفايات مقاس 30", quantity: "10", unitPrice: "47.00", lineTotal: "141.00" },
    { description: "كاسات عصير 12", quantity: "1000", unitPrice: "170.00", lineTotal: "170.00" },
    { description: "معطر جو ml", quantity: "250", unitPrice: "165.00", lineTotal: "165.00" },
  ];

  /* المعتادُ كما في الدفتر: أكياسُ النفايات ٤٧ ريالاً للكرتون (آخرُ فاتورة)، والبقيّةُ بأسماءٍ أخرى فلا معتادَ لها */
  const usual = (d: string) => (d.includes("نفايات") ? 4_700 : null);

  it("الكمّيّةُ من المجموع ÷ السعر، ولا خصمَ يُقيَّد", () => {
    const lines = resolveReadLines(zakopak, 57_200, usual, 0);
    expect(lines.map((l) => [l.qtyText, l.effectiveUnitMinor, l.discountMinor, l.basis])).toEqual([
      ["1", 9_600, 0, "PACK_QTY"],
      ["3", 4_700, 0, "PACK_QTY"],
      ["1", 17_000, 0, "PACK_QTY"],
      ["1", 16_500, 0, "PACK_QTY"],
    ]);
    expect(lines.reduce((s, l) => s + l.netTotalMinor, 0)).toBe(57_200);
  });

  it("صنفٌ يُشترى أوّلَ مرّة: «10 × 47 = 141» ثلاثةُ كراتين بالسعر المطبوع، لا ثلاثون بـ٤٫٧٠ (F13)", () => {
    const lines = resolveReadLines(zakopak, 57_200, () => null, 0);
    expect(lines.map((l) => [l.qtyText, l.effectiveUnitMinor, l.discountMinor, l.basis])).toEqual([
      ["1", 9_600, 0, "PACK_QTY"],
      ["3", 4_700, 0, "PACK_QTY"],
      ["1", 17_000, 0, "PACK_QTY"],
      ["1", 16_500, 0, "PACK_QTY"],
    ]);
  });

  it("والمعتادُ للحبّة يبقى حاكماً مع «الخصم 0.00»: «4 × 100 = 200» ثماني حبّاتٍ بـ٢٥", () => {
    expect(packQuantity(4, [10_000], 20_000, 2_500, true)).toEqual({ quantity: 8, unitMinor: 2_500 });
  });

  it("خصمٌ لم يُقرأ لا يُستدلّ به: يبقى كما كان", () => {
    const lines = resolveReadLines(zakopak, 57_200, usual, null);
    expect(lines[1]).toMatchObject({ qtyText: "10", effectiveUnitMinor: 1_410, basis: "DISCOUNTED" });
  });

  it("خصمٌ مطبوع في الفاتورة: الخصمُ في البند حقيقيّ", () => {
    const line = resolveReadLines([{ description: "Cheesecake", quantity: "4", unitPrice: "100.00", lineTotal: "200.00" }], 20_000, () => 10_000, 20_000)[0];
    expect(line).toMatchObject({ qtyText: "4", effectiveUnitMinor: 5_000, basis: "DISCOUNTED" });
  });

  it("المعتادُ للعبوة لا للكرتون: «6 × 78.26 = 78.26» ستُّ عبواتٍ كما كانت", () => {
    const line = resolveReadLines([{ description: "Oatly Oat Milk 1L", quantity: "6", unitPrice: "78.26", lineTotal: "78.26" }], 7_826, () => 1_304, 0)[0];
    expect(line).toMatchObject({ qtyText: "6", effectiveUnitMinor: 1_304 });
  });

  it("صنفٌ يُباع بالعبوة وبالكرتون: المقسومُ سعرٌ قُيِّد به من قبل فلا يُمسّ (V405912)", () => {
    const usual = Object.assign(() => 7_826, { seen: () => [1_391, 7_826] });
    const line = resolveReadLines([{ description: "Oatly Oat Milk 1L", quantity: "6", unitPrice: "78.26", lineTotal: "78.26" }], 7_826, usual, 0)[0];
    expect(line).toMatchObject({ qtyText: "6", effectiveUnitMinor: 1_304 });
  });

  it("أوسكا IN030131-00615: «19 × 23 = 345» خمسةَ عشرَ كرتوناً", () => {
    const usual = Object.assign(() => 2_300, { seen: () => [2_300] });
    const line = resolveReadLines([{ description: "USR-624X3SOMI GLS SHRT 24*330ML", quantity: "19", unitPrice: "23.00", lineTotal: "345.00" }], 34_500, usual, 0)[0];
    expect(line).toMatchObject({ qtyText: "15", effectiveUnitMinor: 2_300, discountMinor: 0, basis: "PACK_QTY" });
  });

  it("مجموعٌ ليس عدداً صحيحاً من السعر لا يُخمَّن له كمّيّة", () => {
    const line = resolveReadLines([{ description: "علبة", quantity: "7", unitPrice: "140.00", lineTotal: "885.50" }], 88_550, () => null, 0)[0];
    expect(line).toMatchObject({ qtyText: "7", basis: "DISCOUNTED" });
  });
});

describe("بنودٌ طُبعت قبل خصم الفاتورة تُقيَّد بما دُفع", () => {
  const read = (quantity: string, unitPrice: string, lineTotal: string, lineDiscount = "") => ({ description: "صنف", quantity, unitPrice, lineTotal, lineDiscount });
  const brief = (l: ReturnType<typeof resolveReadLines>[number]) => [l.effectiveUnitMinor, l.netTotalMinor, l.listUnitMinor, l.discountMinor, l.basis];

  it("قراءةٌ بلا خانات (89052 كما حُفظت): يتوزّع الخصمُ ويبلغ المجموعُ الصافيَ بالهللة", () => {
    const lines = resolveReadLines([read("8.00", "51.30", "410.40"), read("2.00", "16.52", "33.04")], 33_754, () => null, 10_590);
    expect(lines.reduce((s, l) => s + l.netTotalMinor, 0)).toBe(33_754);
    expect(lines.every((l) => l.basis === "DISCOUNTED")).toBe(true);
  });

  it("وخصمُ السطر المطبوع يُؤخذ كما هو", () => {
    const lines = resolveReadLines([read("8.00", "51.30", "410.40", "102.60"), read("2.00", "16.52", "33.04", "3.30")], 33_754, () => null, 10_590);
    expect(lines.map(brief)).toEqual([[3_848, 30_780, 5_130, 10_260, "DISCOUNTED"], [1_487, 2_974, 1_652, 330, "DISCOUNTED"]]);
  });

  it("ولا يُطرح مرّتين: البنودُ تبلغ الصافيَ أصلاً", () => {
    const [l] = resolveReadLines([read("3", "51.30", "138.51", "15.39")], 13_851, () => null, 1_539);
    expect(brief(l)).toEqual([4_617, 13_851, 5_130, 1_539, "DISCOUNTED"]);
  });

  it("ولا يُخترع خصمٌ: الفرقُ غيرُ الخصم المطبوع، أو لم يُقرأ خصم", () => {
    expect(resolveReadLines([read("1", "100.00", "100.00")], 8_000, () => null, 500)[0].netTotalMinor).toBe(10_000);
    expect(resolveReadLines([read("1", "100.00", "100.00")], 8_000, () => null, null)[0].netTotalMinor).toBe(10_000);
  });

  it("والكمّيّةُ غيرُ المقروءة تبقى غيرَ معروفة", () => {
    const [l] = resolveReadLines([read("", "100.00", "100.00")], 9_000, () => null, 1_000);
    expect([l.basis, l.netTotalMinor]).toEqual(["QTY_UNREAD", 9_000]);
  });

  it("وسطرُ خصمٍ سالبٌ لا يحمل نصيباً", () => {
    expect(discountShares([10_000, -500, 10_000], [], 2_000)).toEqual([1_000, 0, 1_000]);
    expect(discountShares([33_333, 33_333, 33_334], [], 1_000).reduce((a, b) => a + b, 0)).toBe(1_000);
  });
});
