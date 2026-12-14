import { describe, expect, it } from "vitest";
import { buildMonthClose, monthBalances, pickLatestBalance, type MonthFacts } from "./month-close";

const clean: MonthFacts = {
  month: "2026-08",
  currentMonth: "2026-10",
  invoiceCount: 43,
  notTaxValidCount: 0,
  unknownTaxCount: 0,
  unpaidCount: 0,
  unpaidTotalMinor: 0,
  unpostedCount: 0,
  fixedAssetCount: 0,
  openBlockerIssues: 0,
  documentsNeedingReview: 0,
  suppliersWithInvoices: 9,
  suppliersWithStatement: 9,
  suppliersWithStatementIssues: 0,
  bankImportCoversMonth: true,
  bankGapDays: 0,
  bankUnexplainedCount: 0,
  bankUnexplainedMinor: 0,
  bankSupplierUnpostedCount: 0,
  bankSupplierUnpostedMinor: 0,
  bankBalanceStatus: "BALANCED",
  bankBalanceDifferenceMinor: 0,
};

const state = (r: ReturnType<typeof buildMonthClose>, id: string) =>
  r.items.find((i) => i.id === id)?.state;

describe("buildMonthClose", () => {
  it("الشهر النظيف يقفل", () => {
    const r = buildMonthClose(clean);
    expect(r.canClose).toBe(true);
    expect(r.blockers).toHaveLength(0);
    expect(r.warnings).toHaveLength(0);
    expect(r.items.every((i) => i.state === "PASS")).toBe(true);
  });

  it("الشهرُ الجاري لا يُقفَل قبل أن ينتهي", () => {
    const r = buildMonthClose({ ...clean, month: "2026-10" });
    expect(state(r, "month-ended")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
    expect(r.blockers[0].detail).toMatch(/لم ينتهِ/);
  });

  it("الشهرُ القادم لا يُقفَل — تاريخُ فاتورةٍ بعد اليوم لا يفتح إقفاله", () => {
    const r = buildMonthClose({ ...clean, month: "2026-11" });
    expect(state(r, "month-ended")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("الشهرُ المنقضي لا يحمل بندَ الانتهاء", () => {
    expect(state(buildMonthClose({ ...clean, month: "2026-09" }), "month-ended")).toBeUndefined();
  });

  it("الشهر بلا فواتير يمنع إقفاله", () => {
    const r = buildMonthClose({ ...clean, invoiceCount: 0 });
    expect(state(r, "has-invoices")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("التنبيه المانع المفتوح يمنع الإقفال", () => {
    const r = buildMonthClose({ ...clean, openBlockerIssues: 2 });
    expect(state(r, "no-blockers")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("المستند المعلّق يمنع الإقفال", () => {
    const r = buildMonthClose({ ...clean, documentsNeedingReview: 1 });
    expect(state(r, "no-pending-review")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("الفاتورة غير الضريبية تنبّه ولا تمنع — قد لا يملك المالك حيلة فيها", () => {
    const r = buildMonthClose({ ...clean, notTaxValidCount: 9 });
    expect(state(r, "tax-valid")).toBe("WARN");
    expect(r.canClose).toBe(true);
  });

  it("غير المسدّد ينبّه بعدده ومبلغه", () => {
    const r = buildMonthClose({ ...clean, unpaidCount: 3, unpaidTotalMinor: 125_050 });
    expect(state(r, "paid")).toBe("WARN");
    expect(r.items.find((i) => i.id === "paid")!.detail).toContain("1,250.50");
  });

  it("الكشف الناقص يحسب فرقاً لا عدداً مطلقاً", () => {
    const r = buildMonthClose({ ...clean, suppliersWithInvoices: 9, suppliersWithStatement: 4 });
    expect(state(r, "statements")).toBe("WARN");
    expect(r.items.find((i) => i.id === "statements")!.detail).toContain("5 من 9");
  });

  it("شهرٌ كلُّ مورّديه لا يصدرون كشوفاً لا يقول «كشوف ٠ وصلت»", () => {
    const r = buildMonthClose({ ...clean, suppliersWithInvoices: 0, suppliersWithStatement: 0 });
    expect(state(r, "statements")).toBe("PASS");
    expect(r.items.find((i) => i.id === "statements")!.detail).toBe("لا مورّد في هذا الشهر يصدر كشف حساب، فلا كشف يُنتظر");
  });

  it("كشوف أكثر من المورّدين لا تنتج عدداً سالباً", () => {
    const r = buildMonthClose({ ...clean, suppliersWithInvoices: 3, suppliersWithStatement: 5 });
    expect(state(r, "statements")).toBe("PASS");
  });

  it("غياب كشف البنك يمنع الإقفال — أيّام الشهر كلّها فجوة", () => {
    const r = buildMonthClose({ ...clean, bankImportCoversMonth: false });
    expect(state(r, "bank")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("بند الأصول الثابتة لا يظهر إلا حين توجد", () => {
    expect(buildMonthClose(clean).items.some((i) => i.id === "fixed-assets")).toBe(false);
    const r = buildMonthClose({ ...clean, fixedAssetCount: 2 });
    expect(state(r, "fixed-assets")).toBe("WARN");
  });

  it("كل بند فيه خلل يحمل خطوة تالية", () => {
    const r = buildMonthClose({
      ...clean, invoiceCount: 0, notTaxValidCount: 4, unpaidCount: 2,
      unpostedCount: 1, openBlockerIssues: 1, bankImportCoversMonth: false,
    });
    for (const i of r.items) {
      if (i.state !== "PASS") expect(i.action, `البند ${i.id}`).toBeTruthy();
    }
  });

  it("البند السليم لا يحمل خطوة", () => {
    for (const i of buildMonthClose(clean).items) expect(i.action).toBeUndefined();
  });
});

describe("المجهول بند مستقلّ في قائمة الإقفال", () => {
  it("لا يظهر البند إلا حين توجد فواتير لم تقرأ", () => {
    const r = buildMonthClose(clean);
    expect(r.items.some((i) => i.id === "tax-unknown")).toBe(false);
  });

  it("يظهر بعدده وبخطوة تخصّه: اقرأ المستند لا طالب المورّد", () => {
    const r = buildMonthClose({ ...clean, unknownTaxCount: 5 });
    const item = r.items.find((i) => i.id === "tax-unknown")!;
    expect(item.state).toBe("WARN");
    expect(item.detail).toContain("5");
    expect(item.action).toContain("اقرأ محتواها");
  });

  it("المجهول ينبّه ولا يمنع الإقفال", () => {
    expect(buildMonthClose({ ...clean, unknownTaxCount: 9 }).canClose).toBe(true);
  });
});

describe("تغطية البنك ومعادلته", () => {
  /*
    الفجوة كانت تُحسب وتُعرض ولا تمنع — فيُقفَل شهرٌ ينقصه أسبوع من
    الحركات، ويصير الإقفال شهادةً على ما لم يُقرأ.
  */
  it("فجوة في التغطية تمنع الإقفال", () => {
    const r = buildMonthClose({ ...clean, bankGapDays: 7 });
    expect(state(r, "bank-coverage")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("لا فجوة → تمرّ", () => {
    expect(state(buildMonthClose(clean), "bank-coverage")).toBe("PASS");
  });

  /* «طوبقت كل الحركات» لا تعني «الحساب مضبوط» */
  it("فرق غير مفسّر في المعادلة يمنع الإقفال", () => {
    const r = buildMonthClose({
      ...clean, bankBalanceStatus: "UNEXPLAINED", bankBalanceDifferenceMinor: -11_600_00,
    });
    expect(state(r, "bank-balance")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
    expect(r.blockers.some((b) => b.detail.includes("11,600.00"))).toBe(true);
  });

  it("رصيد مجهول ينبّه ولا يمنع — الجهل غير الخطأ", () => {
    const r = buildMonthClose({
      ...clean, bankBalanceStatus: "UNKNOWN", bankBalanceDifferenceMinor: null,
    });
    expect(state(r, "bank-balance")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });

  it("هللة واحدة تمرّ", () => {
    expect(state(buildMonthClose({
      ...clean, bankBalanceStatus: "WITHIN_TOLERANCE", bankBalanceDifferenceMinor: 1,
    }), "bank-balance")).toBe("PASS");
  });

  it("حركات بلا تفسير تنبّه", () => {
    const r = buildMonthClose({
      ...clean, bankUnexplainedCount: 9, bankUnexplainedMinor: 42_000_00,
    });
    expect(state(r, "bank-unexplained")).toBe("WARN");
    expect(r.canClose).toBe(true);
  });

  /* بلا كشفٍ أصلاً لا يُسأل عن فجوةٍ ولا معادلة — السؤال سابقٌ لأوانه */
  it("بلا كشف: لا فحص تغطية ولا معادلة — وغيابه نفسه يمنع الإقفال", () => {
    const r = buildMonthClose({ ...clean, bankImportCoversMonth: false, bankGapDays: 30 });
    expect(state(r, "bank-coverage")).toBeUndefined();
    expect(state(r, "bank-balance")).toBeUndefined();
    expect(state(r, "bank")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
  });
});

describe("ذيلُ الكشف: مبيعات آخر الشهر تصل بعده", () => {
  const month = { ...clean, month: "2026-10", currentMonth: "2026-11" };

  it("كشفٌ لا يبلغ أيام الوصول يمنع الإقفال بعدد ما نقص", () => {
    const r = buildMonthClose({ ...month, bankSettlementTail: { requiredTo: "2026-11-04", missingDays: 4, pendingDays: 0 } });
    expect(state(r, "bank-settlement-tail")).toBe("BLOCK");
    expect(r.canClose).toBe(false);
    expect(r.items.find((i) => i.id === "bank-settlement-tail")?.detail).toContain("4 أيّام");
  });
  it("وأيامٌ لم تأتِ بعدُ تمنع كذلك وتقول إنّ الإقفال بعدها", () => {
    const r = buildMonthClose({ ...month, bankSettlementTail: { requiredTo: "2026-11-04", missingDays: 0, pendingDays: 3 } });
    expect(state(r, "bank-settlement-tail")).toBe("BLOCK");
    expect(r.items.find((i) => i.id === "bank-settlement-tail")?.detail).toContain("فيُقفَل الشهر بعده");
  });
  it("واكتمالُه أو غيابُه لا يضيف بنداً", () => {
    expect(state(buildMonthClose({ ...month, bankSettlementTail: null }), "bank-settlement-tail")).toBeUndefined();
    expect(state(buildMonthClose(month), "bank-settlement-tail")).toBeUndefined();
  });
  it("وبلا كشفٍ أصلاً لا يُسأل عنه — الغيابُ نفسُه مانع", () => {
    const r = buildMonthClose({ ...month, bankImportCoversMonth: false, bankSettlementTail: { requiredTo: "2026-11-04", missingDays: 4, pendingDays: 0 } });
    expect(state(r, "bank-settlement-tail")).toBeUndefined();
  });
  it("ولبنده موضعُ إصلاحٍ", () => {
    const r = buildMonthClose({ ...month, bankSettlementTail: { requiredTo: "2026-11-04", missingDays: 4, pendingDays: 0 } });
    expect(r.items.find((i) => i.id === "bank-settlement-tail")?.href).toBe("/bank");
  });
});

describe("لكلّ بند غير ناجح موضع إصلاحه", () => {
  it("كلّ WARN وBLOCK يحمل رابطاً", () => {
    const r = buildMonthClose({
      ...clean, invoiceCount: 0, openBlockerIssues: 2, documentsNeedingReview: 1,
      unknownTaxCount: 1, notTaxValidCount: 1, unpaidCount: 1, suppliersWithStatement: 0,
      bankImportCoversMonth: false, fixedAssetCount: 1,
    });
    const notPass = r.items.filter((i) => i.state !== "PASS");
    expect(notPass.length).toBeGreaterThan(5);
    expect(notPass.every((i) => Boolean(i.href))).toBe(true);
  });

  it("ولا بند «مقيّدة محاسبياً» — التصدير غير مبنيّ فلا يمرّ أبداً", () => {
    expect(buildMonthClose({ ...clean, unpostedCount: 52 }).items.some((i) => i.id === "posted")).toBe(false);
  });
});


describe("ما يفحص على الفواتير لا يعلن ناجحاً على صفر منها", () => {
  it("شهر بلا فاتورة: لا «كلّها ضريبية كاملة ✓» ولا «مسدّدة ✓» ولا «الكشوف كاملة ✓»", () => {
    const r = buildMonthClose({ ...clean, invoiceCount: 0, suppliersWithInvoices: 0, suppliersWithStatement: 0 });
    const ids = r.items.map((i) => i.id);
    expect(ids).not.toContain("tax-valid");
    expect(ids).not.toContain("paid");
    expect(ids).not.toContain("statements");
    expect(r.items.find((i) => i.id === "has-invoices")!.state).toBe("BLOCK");
  });
});

describe("إقرار الضريبة في قائمة الإقفال", () => {
  it("آخر شهر في الربع ينبّه إلى إقراره وموعده — ولا يمنع الإقفال", () => {
    const r = buildMonthClose({ ...clean, month: "2026-09", vatFiled: false });
    const item = r.items.find((i) => i.id === "vat-return");
    expect(item?.state).toBe("WARN");
    expect(item?.href).toBe("/close/vat?period=2026-Q3");
    expect(r.canClose).toBe(true);
  });
  it("وبعد تسجيل التقديم يمرّ", () => {
    expect(state(buildMonthClose({ ...clean, month: "2026-09", vatFiled: true }), "vat-return")).toBe("PASS");
  });
  it("وشهر في وسط الربع لا يحمل البند", () => {
    expect(state(buildMonthClose({ ...clean, vatFiled: false }), "vat-return")).toBeUndefined();
  });
});


describe("الإقفال يرى ما كان يفوته", () => {
  it("حوالات مورّدين بلا قيد تنبيه بعددها ومبلغها — لا تمنع، وتقرّ بسبب", () => {
    const r = buildMonthClose({ ...clean, bankSupplierUnpostedCount: 20, bankSupplierUnpostedMinor: 72_904_68 });
    const item = r.items.find((i) => i.id === "bank-supplier-unposted")!;
    expect(item.state).toBe("WARN");
    expect(item.detail).toContain("72,904.68");
    expect(item.href).toBe("/bank");
    expect(r.canClose).toBe(true);
  });

  it("كشف وصل وفيه فروق ليس «وصل وتطابق»", () => {
    const r = buildMonthClose({ ...clean, suppliersWithStatementIssues: 2 });
    const item = r.items.find((i) => i.id === "statements")!;
    expect(item.state).toBe("WARN");
    expect(item.detail).toContain("فروق مع سجلاتنا");
    expect(r.canClose).toBe(true);
  });
});

describe("monthBalances — افتتاحيّ الأولى وختاميّ الأخيرة", () => {
  const p = (over: Partial<Parameters<typeof monthBalances>[0][number]>) => ({
    bankAccountId: "A", periodStart: "2026-08-01", periodEnd: "2026-08-31",
    openingMinor: 0, closingMinor: 0, reviewed: false, ...over,
  });

  it("كشفان نصف شهريّان لا يجمع افتتاحيّاهما", () => {
    expect(monthBalances([
      p({ periodEnd: "2026-08-15", openingMinor: 10_000_00, closingMinor: 12_000_00 }),
      p({ periodStart: "2026-08-16", openingMinor: 12_000_00, closingMinor: 9_000_00 }),
    ])).toEqual({ openingMinor: 10_000_00, closingMinor: 9_000_00 });
  });

  it("حسابان يجمعان", () => {
    expect(monthBalances([
      p({ openingMinor: 100, closingMinor: 300 }),
      p({ bankAccountId: "B", openingMinor: 50, closingMinor: 20 }),
    ])).toEqual({ openingMinor: 150, closingMinor: 320 });
  });

  it("ما أدخله إنسان يغلب ما قرئ للمدّة نفسها", () => {
    expect(monthBalances([
      p({ periodEnd: "2026-08-15", openingMinor: 1, closingMinor: 2 }),
      p({ openingMinor: 7, closingMinor: 9, reviewed: true }),
    ])).toEqual({ openingMinor: 7, closingMinor: 9 });
  });

  it("فترةٌ تنقض معادلتُها لا تغلب الصحيحة ولو انتهت بعدها (ديسمبر ١–٣١ القديمة)", () => {
    const stale = p({ periodStart: "2026-12-01", periodEnd: "2026-12-31", openingMinor: 1_000_00, closingMinor: 900_00, creditsMinor: 500_00, debitsMinor: 300_00 });
    const good = p({ periodStart: "2026-12-01", periodEnd: "2026-12-11", openingMinor: 1_000_00, closingMinor: 1_200_00, creditsMinor: 500_00, debitsMinor: 300_00 });
    expect(monthBalances([stale, good])).toEqual({ openingMinor: 1_000_00, closingMinor: 1_200_00 });
    expect(pickLatestBalance([stale, good])).toBe(good);
  });

  it("إن نقضت كلُّ الفترات معادلتَها بقي الترتيبُ القديم — والمجاميعُ المجهولة لا تُدين أحداً", () => {
    const a = p({ periodEnd: "2026-12-31", openingMinor: 0, closingMinor: 5, creditsMinor: 0, debitsMinor: 0 });
    const b = p({ periodEnd: "2026-12-11", openingMinor: 0, closingMinor: 7, creditsMinor: 0, debitsMinor: 0 });
    expect(pickLatestBalance([b, a])).toBe(a);
    const unknown = p({ periodEnd: "2026-12-31", openingMinor: 0, closingMinor: 5 });
    expect(pickLatestBalance([b, unknown])).toBe(unknown);
    expect(pickLatestBalance([])).toBeNull();
  });

  it("فترةٌ وحيدة لا تنغلق تبقى الأحدث — لا يرجع «آخر رصيد» إلى الشهر السابق", () => {
    const nov = p({ periodStart: "2026-11-01", periodEnd: "2026-11-30", openingMinor: 0, closingMinor: 100, creditsMinor: 100, debitsMinor: 0 });
    const dec = p({ periodStart: "2026-12-01", periodEnd: "2026-12-11", openingMinor: 100, closingMinor: 500, creditsMinor: 300, debitsMinor: 0 });
    expect(pickLatestBalance([nov, dec])).toBe(dec);
  });

  it("نصفا شهرٍ أحدهما لا ينغلق: الافتتاحيّ من الأوّل والختاميّ من الآخر", () => {
    const h1 = p({ periodEnd: "2026-08-15", openingMinor: 1_000, closingMinor: 1_500, creditsMinor: 400, debitsMinor: 0 });
    const h2 = p({ periodStart: "2026-08-16", openingMinor: 1_500, closingMinor: 2_000, creditsMinor: 500, debitsMinor: 0 });
    expect(monthBalances([h1, h2])).toEqual({ openingMinor: 1_000, closingMinor: 2_000 });
    const h2bad = { ...h2, creditsMinor: 400 };
    const h1good = { ...h1, creditsMinor: 500 };
    expect(monthBalances([h1good, h2bad])).toEqual({ openingMinor: 1_000, closingMinor: 2_000 });
  });

  it("بلا فترات أو برصيد لم يقرأ: مجهول لا صفر", () => {
    expect(monthBalances([])).toEqual({ openingMinor: null, closingMinor: null });
    expect(monthBalances([p({ openingMinor: null, closingMinor: 5 })])).toEqual({ openingMinor: null, closingMinor: 5 });
  });
});
