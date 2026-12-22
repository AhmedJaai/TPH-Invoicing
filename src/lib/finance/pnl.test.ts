import { describe, expect, it } from "vitest";
import { buildPnl, isRecoverableVat, isTaxSettlement, monthsBetween, ownerPaidDeduction, spreadShare, type PnlInput } from "./pnl";

const base: PnlInput = {
  month: "2026-06", open: false,
  revenue: { paidMinor: 11_500_000, vatMinor: 1_500_000, coveredDays: 30, expectedDays: 30 },
  cogs: {
    purchasesMinor: 3_400_000, purchasesInvoices: 46, purchasesGrossOnly: 0,
    theoreticalMinor: 2_500_000,
    stock: { minor: 3_000_000, openingDay: "2026-05-30", closingDay: "2026-06-27", adjustedDays: 4, countedItems: 30, openingValueMinor: 900_000, closingValueMinor: 1_300_000, suspectItems: [] },
    stockMissing: null, foodicsMinor: 1_800_000, wasteMinor: 100_000, staffMinor: 30_000,
  },
  opex: [
    { category: "RENT", label: "إيجار", amountMinor: 800_000, source: "SPREAD" },
    { category: "SALARY", label: "رواتب", amountMinor: 1_200_000, source: "BANK" },
    { category: "POS_FEE", label: "رسوم", amountMinor: 120_000, source: "BANK" },
  ],
  excluded: [], declaredNone: [], bankGapDays: 0,
};

describe("قائمة الدخل", () => {
  it("شهر كامل: صافي الربح باسمه", () => {
    const p = buildPnl(base);
    expect(p.revenueMinor).toBe(10_000_000);
    expect(p.cogsMethod).toBe("STOCK");
    expect(p.grossProfitMinor).toBe(7_000_000);
    expect(p.grossMarginBp).toBe(7000);
    expect(p.opexMinor).toBe(2_120_000);
    expect(p.profitMinor).toBe(4_880_000);
    expect(p.profitLabel).toBe("صافي الربح");
    expect(p.complete).toBe(true);
    expect(p.gaps).toEqual([]);
    /* الجرد − النظريّة − الهدر */
    expect(p.unexplainedMinor).toBe(400_000);
  });
  it("الشهرُ الجاري بعد رواتب ما مضى منه: يُقال في الاسم، والرواتبُ ليست ناقصة", () => {
    const noSalary = base.opex.filter((o) => o.category !== "SALARY");
    const accrual = { accruedMinor: 700_000, monthMinor: 1_200_000, days: 17, monthDays: 30, unknownPeople: 0 };
    const open = { ...base, open: true, opex: [...noSalary, { category: "SALARY" as const, label: "رواتب ما مضى", amountMinor: 700_000, source: "PAYROLL" as const }], salaryAccrual: accrual };
    const p = buildPnl(open);
    expect(p.profitLabel).toBe("صافي الربح بعد الرواتب — حتى اليوم");
    expect(p.profitMinor).toBe(4_880_000 + 500_000);
    expect(p.lines.find((l) => l.id === "op-SALARY")?.note).toContain("لم تُدفع بعد");
    expect(p.gaps.map((g) => g.id)).toEqual(["OPEN"]);
    expect(buildPnl({ ...open, pendingUtilities: ["الكهرباء"] }).profitLabel).toBe("الربح بعد الرواتب وقبل مرافق الشهر — حتى اليوم");
    /* أوّلُ يومٍ: لا نصيبَ بعد ولا يُقال «لا رواتب مسجّلة» */
    expect(buildPnl({ ...open, opex: noSalary, salaryAccrual: { ...accrual, accruedMinor: 0, days: 0 } }).gaps.some((g) => g.id === "SALARY")).toBe(false);
    /* ولا رواتبَ في المسيّر: الاسمُ كما كان */
    expect(buildPnl({ ...open, opex: noSalary, salaryAccrual: null }).profitLabel).toBe("الربح قبل الرواتب — حتى اليوم");
  });
  it("ثلاجةٌ في المشتريات تُسمّى باسمها ولا تُقال هدراً، والربحُ لا يتغيّر بالتسمية", () => {
    const p = buildPnl({ ...base, cogs: { ...base.cogs, nonStockMinor: 260_000 } });
    expect(p.lines.find((l) => l.id === "cogs-nonstock")?.amountMinor).toBe(260_000);
    expect(p.unexplainedMinor).toBe(140_000);
    expect(p.profitMinor).toBe(buildPnl(base).profitMinor);
  });
  it("سعرٌ تغيّر على مخزون أوّل الشهر يُقال باسمه ولا يُقرأ فاقداً", () => {
    const p = buildPnl({ ...base, cogs: { ...base.cogs, stock: { ...base.cogs.stock!, minor: 3_050_000, repricedMinor: 50_000 } } });
    expect(p.lines.find((l) => l.id === "cogs-repriced")?.amountMinor).toBe(50_000);
    expect(p.unexplainedMinor).toBe(400_000);
    expect(p.profitMinor).toBe(4_830_000);
    /* والأسطرُ تحت التكلفة تجمعها بالهللة */
    const sub = p.lines.filter((l) => l.kind === "sub").reduce((s, l) => s + (l.amountMinor ?? 0), 0);
    expect(sub).toBe(p.cogsMinor);
    /* لم يتغيّر سعرٌ، أو لقطةٌ أقدم من هذا السطر: لا سطرَ بصفر */
    expect(buildPnl(base).lines.some((l) => l.id === "cogs-repriced")).toBe(false);
  });
  it("فاتورةُ وكالة تسويقٍ مصروفٌ باسمه: مجملُ الربح يرتفع بها والربحُ نفسُه (١٢٧)", () => {
    const asGoods = buildPnl({ ...base, cogs: { ...base.cogs, stock: { ...base.cogs.stock!, minor: 3_375_000 }, nonStockMinor: 375_000 } });
    const asMarketing = buildPnl({ ...base, opex: [...base.opex, { category: "MARKETING", label: "شباك — فاتورة 85", amountMinor: 375_000, source: "INVOICE" }] });
    expect(asMarketing.profitMinor).toBe(asGoods.profitMinor);
    expect(asMarketing.grossProfitMinor! - asGoods.grossProfitMinor!).toBe(375_000);
    expect(asMarketing.unexplainedMinor).toBe(asGoods.unexplainedMinor);
    expect(asMarketing.lines.find((l) => l.id === "op-MARKETING")).toMatchObject({ label: "تسويق وإعلان", amountMinor: 375_000, negative: true });
  });
  it("و«مصروف آخر» بفاتورةٍ ينضمّ إلى «أخرى» من الكشف — بابٌ واحد لا سطران", () => {
    const p = buildPnl({ ...base, opex: [...base.opex,
      { category: "OTHER", label: "من الكشف", amountMinor: 10_000, source: "BANK" }, { category: "OTHER", label: "بفاتورة", amountMinor: 5_000, source: "INVOICE" }] });
    expect(p.lines.filter((l) => l.id === "op-OTHER").map((l) => l.amountMinor)).toEqual([15_000]);
  });
  it("تحويلات المالك مصروف كغيره — تطرح من الربح (أحمد، ١٢ أكتوبر ٢٠٢٦)", () => {
    const p = buildPnl({ ...base, opex: [...base.opex, { category: "PERSONAL", label: "تحويل للمالك", amountMinor: 2_000_000, source: "BANK" }] });
    expect(p.opexMinor).toBe(4_120_000);
    expect(p.profitMinor).toBe(2_880_000);
    expect(p.lines.some((l) => l.id === "op-PERSONAL")).toBe(true);
  });
  it("بلا إيجار: «الربح قبل الإيجار» لا «صافي الربح» — وسطره غير معروف لا صفر", () => {
    const p = buildPnl({ ...base, opex: base.opex.filter((o) => o.category !== "RENT") });
    expect(p.profitLabel).toBe("الربح قبل الإيجار");
    expect(p.complete).toBe(false);
    expect(p.gaps.map((g) => g.id)).toEqual(["RENT"]);
    expect(p.lines.find((l) => l.id === "op-RENT")?.amountMinor).toBeNull();
  });
  it("وبلا الاثنين يسمّيان معاً", () => {
    const p = buildPnl({ ...base, opex: base.opex.filter((o) => o.category === "POS_FEE") });
    expect(p.profitLabel).toBe("الربح قبل الإيجار والرواتب");
  });
  it("«لا يوجد» بإقرار المالك يكمل الشهر", () => {
    const p = buildPnl({ ...base, opex: base.opex.filter((o) => o.category !== "RENT"), declaredNone: ["RENT"] });
    expect(p.profitLabel).toBe("صافي الربح");
    expect(p.complete).toBe(true);
  });
  it("إيجار دفعةً من الكشف لم يوزّع: يسأل عنه ولا يقال «مكتمل»", () => {
    const p = buildPnl({ ...base, opex: base.opex.map((o) => (o.category === "RENT" ? { ...o, source: "BANK" as const } : o)) });
    expect(p.gaps.map((g) => g.id)).toEqual(["RENT_LUMP"]);
    expect(p.complete).toBe(false);
    expect(p.profitLabel).toBe("صافي الربح — غير مكتمل");
  });
  it("كهرباءُ الشهر لم تُدفع بعد: «الربح قبل مرافق الشهر» وسطرُها غير معروف لا صفر", () => {
    const p = buildPnl({ ...base, pendingUtilities: ["Saudi Energy 30151604771"] });
    expect(p.profitLabel).toBe("الربح قبل مرافق الشهر");
    expect(p.complete).toBe(false);
    expect(p.gaps.map((g) => g.id)).toEqual(["UTILITY_PENDING"]);
    expect(p.gaps[0].label).toContain("Saudi Energy 30151604771");
    expect(p.lines.find((l) => l.id === "op-UTILITY-PENDING")?.amountMinor).toBeNull();
    /* ولا يتغيّر رقمٌ: النقصُ يُسمّى لا يُخمَّن */
    expect(p.profitMinor).toBe(buildPnl(base).profitMinor);
  });
  it("وثلاثةُ حساباتٍ تُعدّ ولا تُسرد", () => {
    const p = buildPnl({ ...base, pendingUtilities: ["أ", "ب", "ج"] });
    expect(p.gaps[0].label).toContain("3 حسابات مرافق");
  });
  it("ويجتمع مع الإيجار الناقص في اسمٍ واحد", () => {
    const p = buildPnl({ ...base, opex: base.opex.filter((o) => o.category !== "RENT"), pendingUtilities: ["كهرباء"] });
    expect(p.profitLabel).toBe("الربح قبل الإيجار ومرافق الشهر");
  });
  it("فرق سالب يسمّى خطأ بيانات لا ربحاً", () => {
    const p = buildPnl({ ...base, cogs: { ...base.cogs, theoreticalMinor: 3_500_000 } });
    expect(p.unexplainedMinor).toBe(-600_000);
    expect(p.lines.find((l) => l.id === "cogs-unexplained")?.label).toContain("فاتورة لم تُسجَّل");
  });
  it("بلا عدّ: التكلفة مشتريات الشهر ويقال ذلك في اسم الرقم", () => {
    const p = buildPnl({ ...base, cogs: { ...base.cogs, stock: null, stockMissing: "لا عدّ في أوّل الشهر" } });
    expect(p.cogsMethod).toBe("PURCHASES");
    expect(p.cogsMinor).toBe(3_400_000);
    expect(p.profitLabel).toBe("صافي الربح — بتكلفة المشتريات");
    expect(p.complete).toBe(false);
    expect(p.unexplainedMinor).toBeNull();
  });
  it("بلا مبيعات: الربح غير معروف لا سالب", () => {
    const p = buildPnl({ ...base, revenue: null });
    expect(p.revenueMinor).toBeNull();
    expect(p.profitMinor).toBeNull();
    expect(p.gaps[0].id).toBe("NO_REVENUE");
  });
  it("شهر لم ينته وأيّام بلا كشف: يقالان", () => {
    expect(buildPnl({ ...base, open: true }).profitLabel).toBe("صافي الربح — حتى اليوم");
    const p = buildPnl({ ...base, bankGapDays: 5 });
    expect(p.profitLabel).toBe("صافي الربح — غير مكتمل");
    expect(p.complete).toBe(false);
  });
});

describe("التوزيع على أشهر", () => {
  it("مجموع الحصص هو المبلغ بالهللة", () => {
    const months = monthsBetween("2026-08", "2027-01");
    expect(months).toHaveLength(6);
    const shares = months.map((m) => spreadShare(4_750_001, "2026-08", "2027-01", m));
    expect(shares.reduce((s, x) => s + x, 0)).toBe(4_750_001);
    expect(shares[0]).toBe(791_666);
    expect(spreadShare(4_750_000, "2026-08", "2027-01", "2026-07")).toBe(0);
  });
});

it("سداد هيئة الزكاة والضريبة ليس مصروفاً", () => {
  expect(isTaxSettlement("Zakat, Tax and Customs Au thority رقم السداد310007971626300")).toBe(true);
  expect(isTaxSettlement("Ministry of Municipal and Rural Affairs")).toBe(false);
});

describe("فواتيرُ مورّدين سُدّدت من مال المالك (أحمد، ٢٢ أكتوبر ٢٠٢٦)", () => {
  it("تُخصم من تحويلات الشهر فلا يُحسب المبلغُ مرّتين — ولا فوقها", () => {
    expect(ownerPaidDeduction(2_000_000, 115_000)).toEqual({ deductMinor: 115_000, beyondMinor: 0 });
    /* دفعتَ أكثر ممّا حوّلت: الزيادةُ من مالٍ لم يُحسب مصروفاً، فلا يُخصم منها شيء */
    expect(ownerPaidDeduction(100_000, 150_000)).toEqual({ deductMinor: 100_000, beyondMinor: 50_000 });
    expect(ownerPaidDeduction(0, 150_000)).toEqual({ deductMinor: 0, beyondMinor: 150_000 });
    expect(ownerPaidDeduction(500_000, 0)).toEqual({ deductMinor: 0, beyondMinor: 0 });
  });

  it("سطرُ التحويلات يصغر بالمخصوم، والربحُ يكبر به", () => {
    const transfer = { category: "PERSONAL" as const, label: "تحويل للمالك", amountMinor: 2_000_000, source: "BANK" as const };
    const without = buildPnl({ ...base, opex: [...base.opex, transfer] });
    const withPaid = buildPnl({ ...base, opex: [...base.opex, transfer, { category: "PERSONAL", label: "سدّدتَ منها فواتير", amountMinor: -115_000, source: "OWNER_PAID" }] });
    expect(withPaid.opexByCategory.find((c) => c.category === "PERSONAL")?.amountMinor).toBe(1_885_000);
    expect(withPaid.profitMinor).toBe((without.profitMinor ?? 0) + 115_000);
  });
});

describe("ما سُدّد به فاتورةٌ عبر موظّف (084)", () => {
  it("يُعرض سطراً باسمه لا تحت الضريبة", () => {
    const p = buildPnl({ ...base, excluded: [
      { label: "ضريبة رسوم", amountMinor: 1_879, reason: "ضريبة" },
      { label: "فاتورة عبر موظف", amountMinor: 100_000, reason: "مشتريات", kind: "PURCHASES" },
    ] });
    expect(p.lines.find((l) => l.id === "excluded")?.amountMinor).toBe(1_879);
    expect(p.lines.find((l) => l.id === "excluded-purchases")?.amountMinor).toBe(100_000);
  });
});

describe("isRecoverableVat — ضريبةُ الرسوم ليست مصروفاً ولو قُيّدت «رسماً»", () => {
  it("بابُها ضريبة: لا مصروف", () => {
    expect(isRecoverableVat("POS_VAT", "81140155-260610-POS VS VA T 44770")).toBe(true);
    expect(isRecoverableVat("BANK_VAT", null)).toBe(true);
  });

  it("سطرُ «VS/VM/VV» قُيّد رسماً قبل إصلاح المصنِّف (أغسطس–أكتوبر ٢٠٢٦) يُقرأ بالمصنِّف: ضريبة", () => {
    expect(isRecoverableVat("POS_FEE", "REFERENCE : 81140155 VS26 0811 000000")).toBe(true);
    expect(isRecoverableVat("POS_FEE", "REFERENCE : 81140155 VV26 0811 000000")).toBe(true);
    expect(isRecoverableVat("POS_FEE", "REFERENCE : 81140155 VM26 0811 000000")).toBe(true);
  });

  it("الرسمُ نفسُه («FS/FV/FM») يبقى مصروفاً", () => {
    expect(isRecoverableVat("POS_FEE", "REFERENCE : 81140155 FS26 0811 000000")).toBe(false);
    expect(isRecoverableVat("POS_FEE", "81140155-260610-POS FV Fe es 44770")).toBe(false);
    expect(isRecoverableVat("POS_FEE", null)).toBe(false);
    expect(isRecoverableVat("UTILITY", "REFERENCE : 81140155 VS26 0811 000000")).toBe(false);
  });
});

describe("ضريبة رسم بنكي قُيّدت رسماً", () => {
  it("نوع الحركة «ضريبة القيمة المضافة» يجعلها ضريبة تُخصم لا مصروفاً", async () => {
    const { isRecoverableVat, isBankVatType } = await import("./pnl");
    expect(isBankVatType("ضريبة القيمة المضافة")).toBe(true);
    expect(isBankVatType("ضريبه القيمه المضافه")).toBe(true);
    expect(isBankVatType("رسوم تحويل")).toBe(false);
    expect(isRecoverableVat("BANK_FEE", "x", "ضريبة القيمة المضافة")).toBe(true);
    expect(isRecoverableVat("BANK_FEE", "x", "رسوم تحويل")).toBe(false);
    expect(isRecoverableVat("SALARY", "x", "ضريبة القيمة المضافة")).toBe(false);
  });
});

describe("الإهلاك للعلم", () => {
  it("يُعرض تحت الربح ولا يُنقصه، ومعه «الربح بعد الإهلاك»", async () => {
    const { buildPnl } = await import("./pnl");
    const base = { month: "2026-08", open: false, revenue: { paidMinor: 115_000_00, vatMinor: 15_000_00, coveredDays: 31, expectedDays: 31 },
      cogs: { purchasesMinor: 30_000_00, purchasesInvoices: 10, purchasesGrossOnly: 0, theoreticalMinor: null, stock: null, stockMissing: "x", foodicsMinor: null, wasteMinor: 0, staffMinor: null, returnedMinor: null },
      opex: [{ category: "RENT" as const, label: "إيجار", amountMinor: 10_000_00, source: "BANK" as const }], excluded: [], declaredNone: [], bankGapDays: 0 };
    const without = buildPnl(base);
    const withMemo = buildPnl({ ...base, memos: [{ id: "d1", label: "إهلاك", amountMinor: 6_211_32 }] });
    expect(withMemo.profitMinor).toBe(without.profitMinor);
    expect(withMemo.lines.find((l) => l.id === "profit-after-memos")?.amountMinor).toBe((without.profitMinor ?? 0) - 6_211_32);
  });
});

describe("التوزيع بالأيّام", () => {
  it("إيجارُ ١٠ أغسطس – ٩ فبراير: كلُّ شهرٍ بأيّامه، والمجموعُ بالهللة", async () => {
    const { daySpreadShare } = await import("./pnl");
    const months = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"];
    const shares = months.map((m) => daySpreadShare(4_750_000, "2026-08-10", "2027-02-09", m));
    expect(shares).toEqual([567_935, 774_456, 800_272, 774_457, 800_271, 800_272, 232_337]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(4_750_000);
    expect(daySpreadShare(4_750_000, "2026-08-10", "2027-02-09", "2026-07")).toBe(0);
    expect(daySpreadShare(4_750_000, "2026-08-10", "2027-02-09", "2027-03")).toBe(0);
  });
  it("وspreadShare يأخذ الأيّام إن وُجدت ويبقى بالأشهر بدونها", () => {
    expect(spreadShare(4_750_000, "2026-08", "2027-02", "2026-08", { fromDay: "2026-08-10", toDay: "2027-02-09" })).toBe(567_935);
    expect(spreadShare(4_750_000, "2026-08", "2027-01", "2026-08")).toBe(791_666);
  });
});
