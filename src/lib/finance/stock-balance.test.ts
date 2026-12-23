import { describe, expect, it } from "vitest";
import { buildBalanceItem, chooseSource, unbelievableSource, coverWindowDays, runningOut, soldPastEmpty, totalBalance, type BalanceItemInput, type RangeFigures } from "./stock-balance";

const r = (over: Partial<RangeFigures> = {}): RangeFigures => ({
  invoicesMilli: null, invoicesMinor: 0, foodicsMilli: 100_000_000, foodicsMinor: 1_000_000,
  soldMilli: 80_000_000, staffMilli: 1_000_000, wasteMilli: 0, ...over,
});
/** بنٌّ بالجرام: ١٠٠ ريالٍ للكيلو. */
const base: BalanceItemInput = {
  productId: "p", name: "بنّ", baseUnit: "G", rateMilliMinor: 10_000,
  period: r({ foodicsMilli: 30_000_000, foodicsMinor: 300_000, soldMilli: 25_000_000 }),
  /* شهرٌ: سبعون كيلو اشتُريت قبله، ومئةٌ حتى آخره */
  before: r({ foodicsMilli: 70_000_000, foodicsMinor: 700_000 }), toDate: r(), toCount: null, count: null,
};

describe("المشترى والمباع والمتوقّع — بلا اشتراط جرد", () => {
  it("بلا جرد: كم اشتريت وكم بعت وكم يتوقّع أنّه بقي — ولا يقال «ضاع»", () => {
    const b = buildBalanceItem(base);
    expect(b.source).toBe("FOODICS");
    expect(b.purchasedMilli).toBe(30_000_000);
    expect(b.soldMilli).toBe(25_000_000);
    /* ١٠٠ كيلو اشتُريت منذ البداية − ٨٠ بِيعت = ٢٠ */
    expect(b.expectedMilli).toBe(20_000_000);
    expect(b.expectedMinor).toBe(200_000);
    expect(b.lostMilli).toBeNull();
    expect(b.notes).toEqual([]);
  });
  it("بجرد: الضائع = المتوقّع يوم العدّ − المعدود", () => {
    const b = buildBalanceItem({ ...base, toCount: r({ foodicsMilli: 90_000_000, soldMilli: 75_000_000 }), count: { day: "2026-10-10", milli: 12_000_000, source: "FOODICS" } });
    expect(b.lostMilli).toBe(3_000_000);
    expect(b.lostMinor).toBe(30_000);
  });
  it("بيع أكثر ممّا اشتري: شراء لم يسجّل — يقال ولا يخفى", () => {
    const b = buildBalanceItem({ ...base, toDate: r({ foodicsMilli: 50_000_000 }) });
    expect(b.expectedMilli).toBe(-30_000_000);
    expect(b.notes).toEqual(["SOLD_MORE_THAN_BOUGHT"]);
  });
  it("وصفةٌ قديمة كانت تصرف أكثر ممّا يخرج: يُطرح ما زادته قبل أن يُسأل عن فاتورة", () => {
    const over = { ...base, toDate: r({ foodicsMilli: 50_000_000 }) };
    const all = buildBalanceItem({ ...over, recipeFixMilli: 30_000_000 });
    expect(all.notes).toEqual(["OLD_RECIPE"]);
    expect(all.shortMilli).toBe(0);
    const part = buildBalanceItem({ ...over, recipeFixMilli: 10_000_000 });
    expect(part.notes).toEqual(["SOLD_MORE_THAN_BOUGHT"]);
    expect(part.shortMilli).toBe(20_000_000);
    /* والمتوقَّع يبقى كما حُسب: التصحيحُ لا يغيّر الدفتر */
    expect(part.expectedMilli).toBe(-30_000_000);
  });
  it("ومتوقّع سالب يوم العدّ لا يقاس عليه ضياع", () => {
    const b = buildBalanceItem({ ...base, toCount: r({ foodicsMilli: 50_000_000 }), count: { day: "d", milli: 5_000_000, source: "FOODICS" } });
    expect(b.lostMilli).toBeNull();
  });
  it("لا شراء ولا وصفة: غير معروف لا صفر", () => {
    const b = buildBalanceItem({ ...base, before: null, period: r({ foodicsMilli: null, soldMilli: null }), toDate: r({ foodicsMilli: null, soldMilli: null }) });
    expect(b.purchasedMilli).toBeNull();
    expect(b.expectedMilli).toBeNull();
    expect(b.notes).toEqual(["NO_PURCHASES", "NO_RECIPE"]);
  });
  it("ضائع فوق عشرة أضعاف ما بيع رقم مشكوك — يخرج ويسمّى", () => {
    const b = buildBalanceItem({ ...base, toCount: r({ foodicsMilli: 600_000_000, soldMilli: 1_000_000 }), count: { day: "2026-10-10", milli: 500_000, source: "FOODICS" } });
    expect(b.lostMilli).toBeNull();
    expect(b.notes).toContain("SUSPECT_ENTRY");
  });
});

describe("رقمُ شراءٍ لا يصدّقه العدّ ويصدّق الآخر", () => {
  /* كاساتُ ١٢ أونص: ٥٣٬٠٠٠ في فودكس و٥٬٠٠٠ في الفاتورة، بيع ٢٬٨٦٤ وعُدّ ٦٩٠ */
  const cup = (over: Partial<RangeFigures> = {}) => r({ invoicesMilli: 5_000_000, invoicesMinor: 850_00, foodicsMilli: 53_000_000, foodicsMinor: 9_937_50, soldMilli: 2_864_000, staffMilli: 0, ...over });
  const cups: BalanceItemInput = { ...base, baseUnit: "PIECE", rateMilliMinor: 17_000, period: cup(), before: null, toDate: cup(), toCount: cup(), count: { day: "2026-12-19", milli: 690_000, source: "OURS" } };

  it("يُحسب بالفاتورة، ويُسمّى المستبعَدُ برقمه ليُصحَّح، ولا يبقى في «المتوقَّع بقاؤه» مالٌ لا وجود له", () => {
    const b = buildBalanceItem(cups);
    expect(b).toMatchObject({ source: "INVOICES", purchasedMilli: 5_000_000, purchasedMinor: 850_00, expectedMilli: 2_136_000, lostMilli: 1_446_000, foodicsToDateMilli: 53_000_000 });
    expect(b.notes).toEqual(["FOODICS_NOT_BELIEVED"]);
  });
  it("والفاتورةُ كذلك إن كانت هي المنفوخة", () => {
    const swapped = cup({ invoicesMilli: 53_000_000, foodicsMilli: 5_000_000 });
    expect(buildBalanceItem({ ...cups, period: swapped, toDate: swapped, toCount: swapped }).notes).toEqual(["INVOICES_NOT_BELIEVED"]);
  });
  it("بلا عدٍّ لا يُكذَّب أحد، ولا حين يبيع المقهى أكثر ممّا يقوله الأصغر، ولا حين يتقاربان", () => {
    const cost = (m: number) => Math.round(m / 60);
    expect(buildBalanceItem({ ...cups, toCount: null, count: null }).source).toBe("FOODICS");
    expect(unbelievableSource(cup({ soldMilli: 5_100_000, foodicsMilli: 90_000_000 }), 690_000, cost)).toBeNull();
    expect(unbelievableSource(cup({ foodicsMilli: 20_000_000 }), 690_000, cost)).toBeNull();
    expect(unbelievableSource(cup({ invoicesMilli: null }), 690_000, cost)).toBeNull();
  });
});

describe("المشترى من المصدرين: الأكمل هو الأدقّ", () => {
  it("يقال أيّهما أكمل، ومتى اتّفقا", () => {
    expect(chooseSource(r({ invoicesMilli: 145_000_000 }))).toBe("INVOICES");
    expect(chooseSource(r({ invoicesMilli: 21_000_000 }))).toBe("FOODICS");
    expect(chooseSource(r({ invoicesMilli: 99_000_000 }))).toBe("SAME");
    expect(chooseSource(r({ invoicesMilli: 21_000_000, foodicsMilli: null }))).toBe("INVOICES");
    expect(chooseSource(r({ foodicsMilli: null }))).toBeNull();
  });
  it("فواتيرنا أكمل: يحسب بها المتوقّع ولو أدخل في فودكس أقلّ", () => {
    const b = buildBalanceItem({ ...base, toDate: r({ invoicesMilli: 145_000_000, invoicesMinor: 1_450_000 }) });
    expect(b.source).toBe("INVOICES");
    expect(b.expectedMilli).toBe(65_000_000);
    expect(b.invoicesToDateMilli).toBe(145_000_000);
    expect(b.foodicsToDateMilli).toBe(100_000_000);
  });
  it("مشترى الشهر تراكميّ: فاتورة آخر يونيو المدخلة في فودكس أوّل يوليو لا تحسب مرّتين", () => {
    /* حتى آخر يونيو: فواتيرُنا ٥٠ وفودكس ٤٥. حتى آخر يوليو: كلاهما ٦٠ */
    const b = buildBalanceItem({
      ...base,
      before: r({ invoicesMilli: 50_000_000, invoicesMinor: 500_000, foodicsMilli: 45_000_000, foodicsMinor: 450_000 }),
      toDate: r({ invoicesMilli: 60_000_000, invoicesMinor: 600_000, foodicsMilli: 60_000_000, foodicsMinor: 600_000, soldMilli: 40_000_000 }),
    });
    expect(b.purchasedMilli).toBe(10_000_000);
    expect(b.purchasedMinor).toBe(100_000);
  });
});

it("الضائع والزائد لا يتقاصّان", () => {
  const lost = buildBalanceItem({ ...base, toCount: r(), count: { day: "d", milli: 15_000_000, source: "OURS" } });
  const found = buildBalanceItem({ ...base, productId: "q", toCount: r(), count: { day: "d", milli: 25_000_000, source: "OURS" } });
  const t = totalBalance([lost, found]);
  expect(t.lostMinor).toBe(50_000);
  expect(t.foundMinor).toBe(-50_000);
  expect(totalBalance([buildBalanceItem(base)]).lostMinor).toBeNull();
});

describe("كم يكفي المخزون — من آخر عدّ", () => {
  it("المعدودُ + ما اشتُري بعده − ما صُرف بعده، مقسوماً على صرف اليوم في أربعة أسابيع", () => {
    /* عُدّ ١٢ كيلو، واشتُري بعده ١٠ (١٠٠−٩٠)، وصُرف ٥ (٨٠−٧٥) → ١٧ كيلو؛ وصُرف ٢٨ كيلو في ٢٨ يوماً → كيلو في اليوم */
    const b = buildBalanceItem({
      ...base,
      toCount: r({ foodicsMilli: 90_000_000, soldMilli: 75_000_000 }),
      count: { day: "2026-10-10", milli: 12_000_000, source: "OURS" },
      recent: r({ soldMilli: 28_000_000 }),
    });
    expect(b.cover).toEqual({ onShelfMilli: 17_000_000, onShelfMinor: 170_000, dailyUseMilli: 1_000_000, daysLeft: 17, beyondMilli: 0 });
  });

  it("بيع منه فوق كلّ ما على الرفّ: يُحفظ كم زاد ولا يُقصّ عند الصفر", () => {
    /* عُدّ كيلو واحد، ولا شراءَ بعده، وصُرف خمسة → أربعةٌ فوق الرفّ بصرف كيلو في اليوم */
    const at = (countedMilli: number) => buildBalanceItem({
      ...base,
      toCount: r({ soldMilli: 75_000_000 }),
      count: { day: "2026-10-10", milli: countedMilli, source: "OURS" },
      recent: r({ soldMilli: 28_000_000 }),
    });
    expect(at(1_000_000).cover).toEqual({ onShelfMilli: 0, onShelfMinor: 0, dailyUseMilli: 1_000_000, daysLeft: 0, beyondMilli: 4_000_000 });
    expect(soldPastEmpty(at(1_000_000).cover)).toBe(true);
    /* يومان فوق الرفّ فرقُ جرعةٍ أو توصيلُ اليوم — «نفد أو يكاد» كما كان */
    expect(soldPastEmpty(at(3_000_000).cover)).toBe(false);
    expect(runningOut([at(1_000_000), at(3_000_000)]).map((x) => x.count?.milli)).toEqual([3_000_000]);
    /* وما لا صرفَ له اليوم لا يُسأل عنه */
    expect(soldPastEmpty({ dailyUseMilli: 0, beyondMilli: 5_000 })).toBe(false);
    expect(soldPastEmpty(null)).toBe(false);
  });

  it("بلا عدٍّ أو بلا صرفٍ معروف لا يُقال «يكفي»", () => {
    expect(buildBalanceItem({ ...base, recent: r() }).cover).toBeNull();
    expect(buildBalanceItem({
      ...base, toCount: r({ foodicsMilli: 90_000_000, soldMilli: 75_000_000 }),
      count: { day: "d", milli: 12_000_000, source: "OURS" }, recent: r({ soldMilli: null }),
    }).cover).toBeNull();
  });

  it("لم يُصرف شيءٌ في أربعة أسابيع: الكمّيّةُ معروفة والأيّامُ غير معروفة", () => {
    const b = buildBalanceItem({
      ...base, toCount: r({ foodicsMilli: 90_000_000, soldMilli: 75_000_000 }),
      count: { day: "d", milli: 12_000_000, source: "OURS" }, recent: r({ soldMilli: 0 }),
    });
    expect(b.cover?.daysLeft).toBeNull();
  });
});

describe("سعر الوحدة من الفواتير يخالف الكتالوج", () => {
  it("الماءُ بنصف هللة والكتالوجُ ٩٦ هللة — مشكوك؛ وفرقُ الضعف لا", async () => {
    const { unitCostSuspect } = await import("./stock-balance");
    expect(unitCostSuspect(290, 95_833)).toBe(true);
    expect(unitCostSuspect(60_000, 11_500)).toBe(true);
    expect(unitCostSuspect(7_500, 15_600)).toBe(false);
    expect(unitCostSuspect(null, 15_600)).toBe(false);
    expect(unitCostSuspect(0, 15_600)).toBe(false);
  });
});

describe("ما سجّله فودكس في وقته يحكم مع الوصفة — ولا تُتَّهم فاتورةٌ بوصفةٍ متأخّرة", () => {
  const over = { ...base, toDate: r({ foodicsMilli: 50_000_000 }) };
  it("فودكس لم يصرف أكثر ممّا اشتُري: الوصفةُ طُبّقت على ما قبلها", () => {
    expect(buildBalanceItem({ ...over, recordedMilli: 45_000_000 })).toMatchObject({ notes: ["OLD_RECIPE"], shortMilli: 0 });
  });
  it("وصرف أكثر: النقصُ الأقلُّ من القولين", () => {
    expect(buildBalanceItem({ ...over, recordedMilli: 62_000_000 })).toMatchObject({ notes: ["SOLD_MORE_THAN_BOUGHT"], shortMilli: 12_000_000 });
  });
  it("بيع ولم يُشترَ قطّ يُسمّى باسمه", () => {
    expect(buildBalanceItem({ ...base, toDate: r({ foodicsMilli: 0, foodicsMinor: 0 }) }).notes).toEqual(["NEVER_BOUGHT"]);
  });
});

describe("كم يكفي — بما يخرج فعلاً", () => {
  const learned = { factorBp: 13_000, counts: 6, agreeing: 5, lowBp: 12_500, highBp: 13_400 };
  const counted: BalanceItemInput = {
    ...base, toCount: r({ foodicsMilli: 100_000_000, soldMilli: 72_000_000 }), count: { day: "2026-12-19", milli: 26_000_000, source: "FOODICS" },
    recent: r({ soldMilli: 56_000_000 }),
  };
  it("العادةُ تُقصّر الأيّامَ التي تَعِد بها الوصفة، وتقول الفرقَ بالريال", () => {
    /* بالوصفة: ٢٦ − ٨ = ١٨ كيلو ÷ ٢ = ٩ أيّام */
    expect(buildBalanceItem(counted).cover).toMatchObject({ onShelfMilli: 18_000_000, dailyUseMilli: 2_000_000, daysLeft: 9 });
    const real = buildBalanceItem({ ...counted, use: { steps: 6, learned, last: null, recentMilli: 56_000_000, sinceCountMilli: 8_000_000 } });
    expect(real.cover).toEqual({ onShelfMilli: 15_600_000, onShelfMinor: 156_000, dailyUseMilli: 2_600_000, daysLeft: 6, beyondMilli: 0 });
    expect(real.realUse).toMatchObject({ recipeMilli: 56_000_000, realMilli: 72_800_000, extraMinor: 168_000 });
  });
  it("وصنفٌ دخل قبل عشرة أيّام يُقسم صرفُه على عشرة لا على ثمانيةٍ وعشرين", () => {
    expect([null, "2026-05-01", "2026-12-14", "2026-12-22"].map((d) => coverWindowDays(d, "2026-12-23"))).toEqual([28, 28, 10, 7]);
    expect(buildBalanceItem({ ...counted, recent: r({ soldMilli: 20_000_000 }), recentDays: 10 }).cover).toMatchObject({ dailyUseMilli: 2_000_000, daysLeft: 9 });
  });
});
