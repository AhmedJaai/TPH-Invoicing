import { describe, expect, it } from "vitest";
import {
  buildAttention,
  countBySeverity,
  impactByKind,
  prioritize,
  type AttentionFacts,
  missingFilesTitle,
} from "./attention";

const quiet: AttentionFacts = {
  openBlockers: 0, pendingDocuments: 0,
  duplicatePayments: 0, duplicatePaymentAmountMinor: 0, duplicatePaymentEvidence: [],
  notTaxValidCount: 0, vatAtRiskMinor: 0, vatAtRiskEvidence: [],
  unknownTaxCount: 0, unknownTaxEvidence: [],
  overdueMinor: 0, overdueSuppliers: [],
  unclassifiedBankTx: 0, unclassifiedBankAmountMinor: 0, heldBankRows: 0,
  suppliersMissingStatement: [], suppliersWithoutContract: [],
  invoicesWithoutLines: 0,
  unbackedPaymentCount: 0, unbackedPaymentMinor: 0, unbackedPaymentEvidence: [],
  priceRises: [], priceRiseAnnualMinor: 0,
  bankGapDays: 0, bankGapRanges: [], bankBalanceDifferenceMinor: 0,
  duplicateExpenses: 0, duplicateExpenseAmountMinor: 0, duplicateExpenseEvidence: [],
};

const ids = (f: Partial<AttentionFacts>) => buildAttention({ ...quiet, ...f }).map((i) => i.id);

describe("الكشف الواقف", () => {
  it("أسبوع مهلة، وما بعده بند يقول آخر يوم ويفتح الاستيراد", () => {
    expect(ids({ bankLastDay: "2026-09-17", bankStaleDays: 7 })).not.toContain("bank-stale");
    const [item] = buildAttention({ ...quiet, bankLastDay: "2026-09-03", bankStaleDays: 21 });
    expect(item.id).toBe("bank-stale");
    expect(item.title).toContain("3 سبتمبر 2026");
    expect(item.href).toBe("/bank#import");
    expect(item.impact).toEqual({ kind: "BLOCKED", amountMinor: null });
  });

  it("بلا كشف أصلاً لا يقال «واقف» — ذاك سؤال «ابدأ من هنا»", () => {
    expect(ids({ bankLastDay: null, bankStaleDays: null })).not.toContain("bank-stale");
  });
});

describe("العملُ المجدول إن وقف", () => {
  it("الدرايفُ يُفتح مكانُه بسببه، والاثنان بندٌ واحد", () => {
    expect(ids({ jobsDown: [] })).not.toContain("jobs-down");
    const [failed] = buildAttention({ ...quiet, jobsDown: [{ job: "drive", why: "failed", at: "أمس 9:27 م", result: "انتهى تفويض الدرايف" }] });
    expect(failed.id).toBe("jobs-down");
    expect(failed.title).toBe("تعذّرت قراءة الدرايف الآلية");
    expect(failed.detail).toContain("انتهى تفويض الدرايف");
    expect(failed.href).toBe("/documents/drive");
    const both = buildAttention({ ...quiet, jobsDown: [{ job: "daily", why: "late", at: "الأحد", result: "" }, { job: "drive", why: "late", at: "الأحد", result: "" }] });
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ count: 2, title: "العمل الآلي متوقف" });
  });
});

describe("تنبيهاتُ المشتريات عند مسؤولها", () => {
  const item = (returned: number, overdue: number) => buildAttention({ ...quiet, purchaseWithOwner: { returned, overdue } })[0];
  it("لا يعود إلى صاحب المقهى إلّا ما أعاده أو أهمله أسبوعاً — بنداً واحداً يُحسم في مكانه", () => {
    expect(ids({ purchaseWithOwner: { returned: 0, overdue: 0 } })).toEqual([]);
    expect(item(1, 0)).toMatchObject({ id: "purchase-returned", title: "مسؤول المشتريات أعاد إليك تنبيهاً", count: 1, needs: "amounts:view" });
    expect(item(2, 3)).toMatchObject({ title: "مسؤول المشتريات أعاد إليك تنبيهين", count: 5 });
    expect(item(2, 3).detail).toContain("3 تنبيهات لم يعالجها مسؤول المشتريات منذ أسبوع");
    expect(item(0, 1).title).toBe("تنبيه واحد لم يعالجه مسؤول المشتريات منذ أسبوع");
  });
});

describe("إشعارُ الصباح الصامت", () => {
  it("يُقال كم صباحاً ولماذا، ويفتح مكانَ إصلاحه — ولا يُقال شيءٌ ما دام يصل", () => {
    expect(ids({ silentPush: null })).not.toContain("push-silent");
    const [never] = buildAttention({ ...quiet, silentPush: { failures: 50, lastSentAt: null, why: "السبب." } });
    expect(never.id).toBe("push-silent");
    expect(never.title).toContain("لم يصل إلى جوالك منذ فعّلته");
    expect(never.detail).toBe("فشل إرساله 50 صباحاً. السبب.");
    expect(never.href).toBe("/settings#push");
    const [stopped] = buildAttention({ ...quiet, silentPush: { failures: 3, lastSentAt: "3 ديسمبر 2026", why: "السبب." } });
    expect(stopped.title).toContain("منذ 3 ديسمبر 2026");
    expect(stopped.detail).toContain("3 صباحات");
  });
});

describe("buildAttention", () => {
  it("البيانات النظيفة لا تنتج بنوداً", () => {
    expect(buildAttention(quiet)).toHaveLength(0);
  });

  it("كل بند يحمل خطوة ومكاناً يعالج فيه", () => {
    const items = buildAttention({
      ...quiet, duplicatePayments: 2, vatAtRiskMinor: 5_000, notTaxValidCount: 3,
      overdueMinor: 90_000, overdueSuppliers: [{ label: "أ" }],
      unclassifiedBankTx: 40, unclassifiedBankAmountMinor: 12_000,
      unknownTaxCount: 5, invoicesWithoutLines: 4, pendingDocuments: 1,
      suppliersMissingStatement: ["ب"], suppliersWithoutContract: ["ج"],
      priceRises: [{ label: "بن" }], priceRiseAnnualMinor: 40_000, openBlockers: 1,
    });
    expect(items.length).toBeGreaterThan(8);
    for (const i of items) {
      expect(i.action, i.id).toBeTruthy();
      expect(i.href, i.id).toMatch(/^\//);
    }
  });

  it("الحرج يسبق العالي يسبق المتوسّط", () => {
    const items = buildAttention({
      ...quiet, duplicatePayments: 1, vatAtRiskMinor: 1_000, notTaxValidCount: 1,
      unknownTaxCount: 1,
    });
    expect(items.map((i) => i.severity)).toEqual(["CRITICAL", "HIGH", "MEDIUM"]);
  });

  it("عند تساوي الدرجة يسبق الأكبر مالاً", () => {
    const items = buildAttention({
      ...quiet,
      vatAtRiskMinor: 1_000, notTaxValidCount: 1,
      overdueMinor: 500_000, overdueSuppliers: [{ label: "أ" }],
    });
    expect(items[0].id).toBe("overdue");
  });

  it("يفرّق بين «مجهولة» و«غير صالحة» — العلاجان مختلفان", () => {
    const unknown = buildAttention({ ...quiet, unknownTaxCount: 5 })[0];
    const invalid = buildAttention({ ...quiet, notTaxValidCount: 5, vatAtRiskMinor: 900 })[0];
    expect(unknown.action).toContain("اقرأ");
    expect(invalid.action).toContain("اطلب");
    expect(unknown.id).not.toBe(invalid.id);
  });

  it("الضريبة المعرّضة لا تظهر ما لم يكن لها مبلغ معلوم", () => {
    expect(ids({ notTaxValidCount: 9, vatAtRiskMinor: 0 })).not.toContain("vat-at-risk");
  });

  it("الحركات غير المصنّفة توجّه إلى الحركات نفسها لا إلى صفحة جامعة", () => {
    const item = buildAttention({ ...quiet, unclassifiedBankTx: 20, unclassifiedBankAmountMinor: 5_000 })[0];
    /*
      ورشةُ القرار صارت لوحاً داخل البند نفسه، لا صفحةً مستقلّة تُسمّى
      «طابور المراجعة» وتُفتَح فارغة. والرابط يفتح البند وورشتَه معاً.
    */
    expect(item.href).toBe("/attention?item=unclassified-bank");
    expect(item.area).toBe("BANK");
  });

  it("ارتفاع الأسعار يصير حرجاً عند تجاوز ألف ريال سنوياً", () => {
    expect(buildAttention({ ...quiet, priceRiseAnnualMinor: 50_000, priceRises: [{ label: "أ" }] })[0].severity)
      .toBe("MEDIUM");
    expect(buildAttention({ ...quiet, priceRiseAnnualMinor: 150_000, priceRises: [{ label: "أ" }] })[0].severity)
      .toBe("HIGH");
  });

  it("الأدلّة تمرّر كما هي", () => {
    const item = buildAttention({
      ...quiet, suppliersMissingStatement: ["أوراق الزيتون", "غاناش"],
    })[0];
    expect(item.evidence.map((e) => e.label)).toEqual(["أوراق الزيتون", "غاناش"]);
  });
});

describe("countBySeverity", () => {
  it("يعدّ كل درجة", () => {
    const items = buildAttention({
      ...quiet, duplicatePayments: 1, unknownTaxCount: 1, invoicesWithoutLines: 1,
    });
    const c = countBySeverity(items);
    expect(c.CRITICAL).toBe(1);
    expect(c.MEDIUM).toBe(2);
    expect(c.HIGH).toBe(0);
  });

  it("القائمة الفارغة أصفار", () => {
    expect(countBySeverity([])).toEqual({ CRITICAL: 0, HIGH: 0, MEDIUM: 0, OPPORTUNITY: 0 });
  });
});

describe("الأثر", () => {
  it("كل بند يحمل أثراً مصنّفاً", () => {
    const items = buildAttention({
      ...quiet,
      duplicatePayments: 2, duplicatePaymentAmountMinor: 300_00,
      vatAtRiskMinor: 500_00, notTaxValidCount: 3,
      priceRises: [{ label: "حليب", sub: "لافا" }], priceRiseAnnualMinor: 640_000,
      openBlockers: 1,
    });
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.impact).toBeDefined();
      expect(typeof i.impact.kind).toBe("string");
    }
  });

  it("المال الذي قد يسترد لا يخلط بالمعرّض للضياع", () => {
    const items = buildAttention({
      ...quiet,
      duplicatePayments: 1, duplicatePaymentAmountMinor: 1_000_00,
      vatAtRiskMinor: 2_000_00, notTaxValidCount: 4,
    });
    const dup = items.find((i) => i.id === "duplicate-payments")!;
    const vat = items.find((i) => i.id === "vat-at-risk")!;
    expect(dup.impact.kind).toBe("RECOVERABLE");
    expect(vat.impact.kind).toBe("AT_RISK");
  });

  it("المستحقّ المتأخّر مال عليك لا مال يضيع", () => {
    const items = buildAttention({ ...quiet, overdueMinor: 5_000_00, overdueSuppliers: [{ label: "س" }] });
    expect(items.find((i) => i.id === "overdue")!.impact.kind).toBe("OWED");
  });

  it("ما لا يقدّر مبلغه يبقى null لا صفراً", () => {
    const items = buildAttention({ ...quiet, pendingDocuments: 4 });
    expect(items[0].impact.amountMinor).toBeNull();
  });
});

describe("prioritize", () => {
  const noisy = () =>
    buildAttention({
      ...quiet,
      duplicatePayments: 1, duplicatePaymentAmountMinor: 800_00,
      openBlockers: 2,
      vatAtRiskMinor: 1_500_00, notTaxValidCount: 5,
      overdueMinor: 9_000_00, overdueSuppliers: [{ label: "س" }],
      unclassifiedBankTx: 3, unclassifiedBankAmountMinor: 300_00,
      pendingDocuments: 6,
      invoicesWithoutLines: 2,
    });

  it("ثلاثة في الأعلى والباقي مطويّ", () => {
    const items = noisy();
    const { top, rest } = prioritize(items);
    expect(top).toHaveLength(3);
    expect(top.length + rest.length).toBe(items.length);
  });

  it("لا يتكرّر بند بين الأعلى والباقي", () => {
    const { top, rest } = prioritize(noisy());
    const all = [...top, ...rest].map((i) => i.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("الحرج يسبق العالي مهما كان مبلغه أصغر", () => {
    const { top } = prioritize(noisy());
    expect(top[0].severity).toBe("CRITICAL");
  });

  it("داخل الشدّة الواحدة يسبق الأكبر أثراً", () => {
    const { top, rest } = prioritize(noisy(), 10);
    const all = [...top, ...rest].filter((i) => i.severity === "HIGH");
    for (let i = 1; i < all.length; i++) {
      expect(all[i - 1].impact.amountMinor ?? 0).toBeGreaterThanOrEqual(all[i].impact.amountMinor ?? 0);
    }
  });

  it("الترتيب ثابت لا يتقلّب بين استدعاءين", () => {
    const a = prioritize(noisy(), 5).top.map((i) => i.id);
    const b = prioritize(noisy(), 5).top.map((i) => i.id);
    expect(a).toEqual(b);
  });

  it("لا تنكسر حين تكون البنود أقلّ من الحدّ", () => {
    const { top, rest } = prioritize(buildAttention({ ...quiet, pendingDocuments: 1 }));
    expect(top).toHaveLength(1);
    expect(rest).toEqual([]);
  });

  it("لا شيء ينتج لا شيء", () => {
    expect(prioritize([])).toEqual({ top: [], rest: [] });
  });
});

describe("impactByKind", () => {
  it("لا تجمع الأنواع بعضها إلى بعض", () => {
    const items = buildAttention({
      ...quiet,
      duplicatePayments: 1, duplicatePaymentAmountMinor: 1_000_00,
      vatAtRiskMinor: 2_000_00, notTaxValidCount: 2,
    });
    const by = impactByKind(items);
    expect(by.RECOVERABLE?.amountMinor).toBe(1_000_00);
    expect(by.AT_RISK?.amountMinor).toBe(2_000_00);
    expect(by.RECOVERABLE?.count).toBe(1);
  });

  it("المجهول مبلغه يعدّ ولا يضاف صفره إلى مبلغ", () => {
    const by = impactByKind(buildAttention({ ...quiet, pendingDocuments: 3 }));
    expect(by.BLOCKED?.count).toBe(1);
    expect(by.BLOCKED?.amountMinor).toBe(0);
  });
});

describe("كل تنبيه يفتح سجلّه بعينه", () => {
  const noisy = buildAttention({
    ...quiet,
    duplicatePayments: 1, duplicatePaymentAmountMinor: 100_00,
    openBlockers: 1,
    vatAtRiskMinor: 500_00, notTaxValidCount: 3,
    unknownTaxCount: 4,
    overdueMinor: 900_00, overdueSuppliers: [{ label: "س" }],
    unclassifiedBankTx: 5, unclassifiedBankAmountMinor: 300_00,
    pendingDocuments: 2,
    invoicesWithoutLines: 6,
    suppliersMissingStatement: ["أ"],
    suppliersWithoutContract: ["ب"],
    priceRises: [{ label: "حليب" }], priceRiseAnnualMinor: 200_000,
  });

  /**
   * الصفحات الجامعة تعرض بطاقاتٍ لا سجلات، فالوصول إليها من تنبيه
   * يترك المستخدم يبحث من جديد — وهو ما كان يفعله قبل هذا.
   */
  const HUBS = ["/money", "/purchases", "/performance", "/analysis", "/suppliers", "/bank", "/"];

  it("لا تنبيه يرسل إلى صفحة جامعة", () => {
    expect(noisy.length).toBeGreaterThan(6);
    for (const i of noisy) {
      expect(HUBS, `${i.id} يرسل إلى صفحة جامعة`).not.toContain(i.href);
    }
  });

  it("تنبيهات الفواتير تفتح القائمة مرشّحةً", () => {
    for (const id of ["vat-at-risk", "unknown-tax", "no-lines", "overdue"]) {
      const item = noisy.find((i) => i.id === id);
      if (!item) continue;
      expect(item.href, id).toContain("/purchases/invoices?");
    }
  });

  it("لكل تنبيه نصّ فعل يقول إلى أين يذهب", () => {
    for (const i of noisy) {
      expect(i.actionLabel, i.id).toBeTruthy();
      expect(i.actionLabel).not.toBe("عالجها");
    }
  });
});

describe("الغائب يرى", () => {
  /*
    كل بندٍ آخر يصف شيئاً موجوداً فيه خلل، وهذا يصف شيئاً غائباً —
    فيبدو النظام تامّاً وهو ناقص.
  */
  it("فجوة التغطية بند حرج بمداها", () => {
    const items = buildAttention({
      ...quiet,
      bankGapDays: 12,
      bankGapRanges: [{ label: "2026-08-09 ← 2026-08-20", sub: "12 يوماً بلا كشف" }],
    });
    const gap = items.find((i) => i.id === "bank-coverage-gap");
    expect(gap?.severity).toBe("CRITICAL");
    expect(gap?.evidence).toHaveLength(1);
    /* المرساةُ تنزل به إلى الاستيراد — وهو ما يسدّ الفجوة */
    expect(gap?.href).toBe("/bank#import");
  });

  it("فرق المعادلة بند حرج بمبلغه", () => {
    const item = buildAttention({ ...quiet, bankBalanceDifferenceMinor: -11_600_00 })
      .find((i) => i.id === "bank-balance-difference");
    expect(item?.severity).toBe("CRITICAL");
    expect(item?.amountMinor).toBe(11_600_00);
    expect(item?.detail).toContain("خارجة لم تُقرأ");
  });

  it("وفرق صغير (١٫٧٣) يقال بمبلغه ولا يرفع حرجاً", () => {
    const item = buildAttention({ ...quiet, bankBalanceDifferenceMinor: 173 }).find((i) => i.id === "bank-balance-difference");
    expect(item?.severity).toBe("MEDIUM");
    expect(item?.title).toContain("1.73");
  });

  it("هللة ليست فرقاً", () => {
    expect(ids({ bankBalanceDifferenceMinor: 1 })).not.toContain("bank-balance-difference");
  });

  it("المعادلة المجهولة لا تنتج بنداً — الجهل يعلن في الإقفال لا هنا", () => {
    expect(ids({ bankBalanceDifferenceMinor: null })).not.toContain("bank-balance-difference");
  });
});

describe("ازدواج المصروف", () => {
  /*
    يُعرَض ولا يُحذَف: القيد الآليّ كاد يمحو ثلاثة مصروفات حقيقية من
    بيانات المقهى، لكلٍّ حركتُها البنكية ببصمتها.
  */
  it("بند عال بمبلغ الزائد لا بمبلغ الكلّ", () => {
    const item = buildAttention({
      ...quiet, duplicateExpenses: 2, duplicateExpenseAmountMinor: 1_200_00,
    }).find((i) => i.id === "duplicate-expenses");
    expect(item?.severity).toBe("HIGH");
    expect(item?.amountMinor).toBe(1_200_00);
    expect(item?.action).toContain("بنفسك");
  });

  it("ولا بند بلا ازدواج", () => {
    expect(ids({})).not.toContain("duplicate-expenses");
  });
});

/* ═══════════════════════════════════════════════════════════════
   «لمن دفعنا بلا فاتورة؟»

   السؤال الذي كان أحمد يراجعه بيده كلّ أسبوع في دفتره، ولم يكن في
   النظام موضعٌ يجيبه. والدفعة غير المخصَّصة حالٌ صحيحة لا خطأ — لكنّها
   عملٌ باقٍ: تصل الفاتورة، أو يُعلَن أنّ المورّد لا يصدرها فيُطلَب
   عقدُ توريد. وبلا فاتورةٍ ضريبية لا يُخصَم مدخلُ الضريبة.
   ═══════════════════════════════════════════════════════════════ */
describe("مال خرج ولا فاتورة تفسّره", () => {
  it("يعرض بند عالي الأهمّية بأثر «لم ينسب»", () => {
    const items = buildAttention({
      ...quiet,
      unbackedPaymentCount: 3,
      unbackedPaymentMinor: 5_432_60,
      unbackedPaymentEvidence: [{ label: "غاناش", sub: "2026-09-02", amountMinor: 5_432_60 }],
    });
    const item = items.find((i) => i.id === "unbacked-payments");
    expect(item).toBeDefined();
    expect(item!.severity).toBe("HIGH");
    expect(item!.impact.kind).toBe("UNATTRIBUTED");
    expect(item!.amountMinor).toBe(5_432_60);
    expect(item!.evidence).toHaveLength(1);
  });

  it("ولا يعرض حين لا شيء معلّق", () => {
    expect(buildAttention(quiet).find((i) => i.id === "unbacked-payments"))
      .toBeUndefined();
  });
});

describe("كلّ عدد في العنوان يمرّ بتمييزه (CODE-107)", () => {
  /*
    كان «1 مصروفاً يصف حدثاً» و«13 دفعة خرجت» يُكتبان بالرقم خامّاً —
    والواحد والاثنان صيغتان لا رقمان: «دفعة واحدة» و«دفعتان».
  */
  const facts = (n: number): Partial<AttentionFacts> => ({
    bankGapDays: n, duplicateExpenses: n, duplicateExpenseAmountMinor: 100,
    unbackedPaymentCount: n, unbackedPaymentMinor: 100, openBlockers: n,
  });

  it("الواحد والاثنان بلا رقم", () => {
    for (const n of [1, 2]) {
      for (const i of buildAttention({ ...quiet, ...facts(n) })) {
        expect(i.title, i.id).not.toMatch(new RegExp(`(^|\\s)${n}\\s`));
      }
    }
  });

  it("وما فوق العشرة مفرد منصوب", () => {
    const titles = buildAttention({ ...quiet, ...facts(13) }).map((i) => i.title);
    expect(titles).toContain("13 يوماً بلا كشف بنكي");
    expect(titles).toContain("13 دفعة لم تُنسب إلى فاتورة");
    expect(titles).toContain("13 مانعاً لم يُعالَج");
  });
});

describe("التنبيه يغلق بقرار (SCN-104)", () => {
  it("المطالب به بند متوسّط لا حرج", () => {
    const items = buildAttention({
      ...quiet, duplicatePaymentsClaimed: 1, duplicatePaymentClaimedMinor: 2_350_77,
    });
    expect(items.map((i) => i.id)).toEqual(["duplicate-payments-claimed"]);
    expect(items[0].severity).toBe("MEDIUM");
    /* الحسمُ صار لوحاً داخل البند — والرابط يفتح البندَ بعينه */
    expect(items[0].href).toBe("/attention?item=duplicate-payments-claimed");
  });

  it("المجموعة المحسومة لا تعدّ — لا بند حرج ولا متوسّط", () => {
    expect(ids({ duplicatePayments: 0, duplicatePaymentsClaimed: 0 })).toEqual([]);
  });

  it("مورّد بلا فواتير يعرض في «عقد التوريد» بماله", () => {
    const item = buildAttention({
      ...quiet,
      suppliersWithoutContract: ["مريم"],
      suppliersWithoutContractEvidence: [{ label: "مريم", amountMinor: 2_560_00 }],
    }).find((i) => i.id === "no-contract");
    expect(item?.evidence[0].amountMinor).toBe(2_560_00);
  });
});

describe("مال خرج مرّتين — الجملة تتبع الدليل", () => {
  const item = (f: Partial<AttentionFacts>) =>
    buildAttention({ ...quiet, duplicatePayments: 1, duplicatePaymentAmountMinor: 1_180_40, ...f })
      .find((i) => i.id === "duplicate-payments")!;

  it("بمرجعين مختلفين يقال إنّهما عمليّتان", () => {
    expect(item({ duplicatePaymentsDistinct: 1 }).detail).toContain("مرجع سداد مستقل");
  });

  it("بلا مرجعين لا يدّعى مرجع مستقلّ — والفعل تحقّق قبل المطالبة", () => {
    const i = item({ duplicatePaymentsDistinct: 0 });
    expect(i.detail).not.toContain("مستقل");
    expect(i.detail).toContain("لا يمكن الجزم");
    expect(i.action).toContain("إن ظهر");
  });
});


describe("حوالة لمورّد خرجت ثم عادت — findReversals موصولةً", () => {
  it("لا بند حين لا ردّ", () => {
    expect(buildAttention(quiet).some((i) => i.id === "bounced-payments")).toBe(false);
  });

  it("بند عال يفتح الحركة الأولى، ومبلغه مستحقّ عليك", () => {
    const items = buildAttention({
      ...quiet,
      bouncedPayments: [{ label: "غاناش", sub: "خرجت …", amountMinor: 4_250_00, href: "/bank/tx/t1" }],
      bouncedPaymentMinor: 4_250_00,
      firstBouncedTransactionId: "t1",
    });
    const b = items.find((i) => i.id === "bounced-payments");
    expect(b?.severity).toBe("HIGH");
    expect(b?.href).toBe("/bank/tx/t1");
    expect(b?.impact).toEqual({ kind: "OWED", amountMinor: 4_250_00 });
    expect(b?.title).toContain("خرجت ثم عادت");
  });
});

describe("فواتير أرشفت ولم تقيّد", () => {
  it("لا بند حين لا شيء", () => {
    expect(ids({})).not.toContain("unrecorded-invoices");
  });

  it("بند عال يفتح ملفّ أوّلها، ومبلغه مستحقّ حين تعرف كلّ المبالغ", () => {
    const [item] = buildAttention({
      ...quiet,
      unrecordedInvoices: [
        { label: "لوريفا كيك", sub: "…", amountMinor: 253_00, href: "/documents/file/d1#fix" },
        { label: "لافا كمبوتشا", sub: "…", amountMinor: 135_00, href: "/documents/file/d2#fix" },
      ],
    });
    expect(item.id).toBe("unrecorded-invoices");
    expect(item.severity).toBe("HIGH");
    expect(item.href).toBe("/documents/file/d1#fix");
    expect(item.impact).toEqual({ kind: "OWED", amountMinor: 388_00 });
  });

  it("المبلغ المجهول لا يجمع صفراً — الأثر «غير معروف»", () => {
    const [item] = buildAttention({
      ...quiet,
      unrecordedInvoices: [
        { label: "أ", amountMinor: 100_00, href: "/documents/file/a" },
        { label: "ب", href: "/documents/file/b" },
      ],
    });
    expect(item.impact.amountMinor).toBeNull();
  });
});

describe("صفوف الكشف المحفوظة لقرارك", () => {
  it("بند واحد يفتح صفحة البنك، ولا قدر يفترض صفراً", () => {
    const item = buildAttention({ ...quiet, heldBankRows: 2 }).find((i) => i.id === "held-bank-rows")!;
    expect(item.count).toBe(2);
    expect(item.href).toBe("/bank#queue");
    expect(item.impact.amountMinor).toBeNull();
  });
});

describe("كشف المورّد يخالف دفترنا", () => {
  it("غاناش: البند يقول الفرق ويفتح كشفه", () => {
    const [item] = buildAttention({ ...quiet, statementGaps: [{ supplierName: "غاناش", slug: "Ganache", day: "2026-08-31", theirsMinor: 5432_60, oursMinor: 4784_00, gapMinor: -648_60 }] });
    expect(item.id).toBe("statement-ledger-gap");
    expect(item.title).toContain("غاناش");
    expect(item.amountMinor).toBe(648_60);
    expect(item.href).toBe("/statements?supplier=Ganache");
  });

  it("وبلا فرق لا بند", () => {
    expect(ids({ statementGaps: [] })).not.toContain("statement-ledger-gap");
  });

  it("لوريفا: كشفٌ بلا رصيدٍ مقروء فيه فاتورةٌ ليست عندنا — بندٌ يسمّيها ويفتح كشوفه", () => {
    const [item] = buildAttention({ ...quiet, statementMissing: [{ supplierName: "لوريفا كيك", slug: "Loreva", ref: "SI-0106", day: "2026-10-10", amountMinor: 497_98, unclear: false }] });
    expect(item.id).toBe("statement-invoice-missing");
    expect(item.title).toContain("SI-0106");
    expect(item.amountMinor).toBe(497_98);
    expect(item.href).toBe("/suppliers/Loreva?tab=statements");
  });

  it("فرقُ الكشف وأسطرُه بندٌ واحد: باسم الفاتورة إن فسّرته كلَّه، وبالفرق إن بقي منه شيء", () => {
    const gap = { supplierName: "غاناش", slug: "Ganache", day: "2026-11-28", theirsMinor: 3036_00, oursMinor: 2732_40, gapMinor: -303_60 };
    const missing = { supplierName: "غاناش", slug: "Ganache", ref: "CIV-009001195", day: "2026-11-28", amountMinor: 303_60, unclear: false };
    const named = buildAttention({ ...quiet, statementGaps: [gap], statementMissing: [missing] });
    expect(named.map((i) => i.id)).toEqual(["statement-invoice-missing"]);
    expect(named[0].title).toContain("CIV-009001195");
    expect(ids({ statementGaps: [{ ...gap, gapMinor: -400_00 }], statementMissing: [missing] })).toEqual(["statement-ledger-gap"]);
  });

  it("سدادٌ لم يقيّده المورّد في كشفه — بندٌ بالمبلغ يفتح صفحتَه", () => {
    const [item] = buildAttention({ ...quiet, statementPaidMissing: [{ supplierName: "بيكوف", slug: "BeCof", paymentId: "p1", day: "2026-10-02", amountMinor: 690_00, method: "BANK_TRANSFER", periodTo: "2026-10-20" }] });
    expect(item.id).toBe("statement-payment-missing");
    expect(item.title).toContain("بيكوف");
    expect(item.amountMinor).toBe(690_00);
    expect(item.href).toBe("/suppliers/BeCof");
  });

  it("شهرٌ مفتوح بين أشهرٍ مقفلة — بندٌ يفتح إقفالَه", () => {
    const [item] = buildAttention({ ...quiet, monthsLeftOpen: ["2026-07"] });
    expect(item.id).toBe("month-left-open");
    expect(item.href).toBe("/close?month=2026-07");
    expect(item.needs).toBe("month:close");
  });

  it("نقدُ شهرٍ منقضٍ لم يُكتب في إقراره — بندٌ بضريبته يفتح موضعَ إدخاله", () => {
    const [item] = buildAttention({ ...quiet, vatCashUnentered: [{ month: "2026-11", periodKey: "2026-Q4", foodicsCashMinor: 5_554_17, vatMinor: 724_46 }] });
    expect(item).toMatchObject({ id: "vat-cash-unentered", amountMinor: 724_46, href: "/close/vat?period=2026-Q4#cash", needs: "month:close" });
    expect(item.title).toContain("نوفمبر");
    expect(ids({ vatCashUnentered: [] })).toEqual([]);
  });

  it("تحويلُ المالك يومَ الراتب يساوي رواتبَ بعينها — بندٌ لمن يرى الرواتب، بلا أسماء", () => {
    const payroll = { unlinkedSalary: { count: 0, amountMinor: 0 }, unreviewedCheckins: 0, missingRates: [], payday: { count: 1, amountMinor: 12_005_61, people: 4 } };
    const [item] = buildAttention({ ...quiet, payroll });
    expect(item).toMatchObject({ id: "payroll-payday", needs: "payroll:view", amountMinor: 12_005_61, href: "/payroll#payday", evidence: [] });
    expect(ids({ payroll: { ...payroll, payday: null } })).toEqual([]);
  });

  it("سعرُ وحدةٍ لا يُصدَّق — بندٌ يسمّي الصنفَ ونسبتَه ويفتح موضعَ التصحيح", () => {
    const [item] = buildAttention({ ...quiet, unitCostSuspects: [{ name: "مياه معدنية", ratio: 0.003 }] });
    expect(item.id).toBe("unit-cost-suspect");
    expect(item.title).toContain("مياه معدنية");
    expect(item.href).toBe("/finance/stock#unit-cost");
    expect(item.evidence[0].sub).toContain("أقل");
  });

  it("ولا سدادَ غائباً لا بند", () => {
    expect(ids({ statementPaidMissing: [] })).not.toContain("statement-payment-missing");
  });
});

describe("موعد إقرار الضريبة", () => {
  const due = { periodKey: "2026-Q3", label: "الربع الثالث 2026", deadline: "2026-10-31" };
  it("يظهر بموعده ورابط صفحته حتى يسجّل تقديمه", () => {
    const [item] = buildAttention({ ...quiet, vatReturnsDue: [{ ...due, daysLeft: 24 }] }).filter((i) => i.id === "vat-return-due");
    expect(item).toMatchObject({ area: "VAT", severity: "MEDIUM", href: "/close/vat?period=2026-Q3" });
    expect(item.impact.amountMinor).toBeNull();
  });
  it("يشتدّ قبل الموعد بعشرة أيّام وبعد فواته", () => {
    const sev = (daysLeft: number) => buildAttention({ ...quiet, vatReturnsDue: [{ ...due, daysLeft }] }).find((i) => i.id === "vat-return-due")?.severity;
    expect(sev(10)).toBe("HIGH");
    expect(sev(-3)).toBe("HIGH");
  });
  it("ربعان لم يُقدَّما: الأقدمُ يقود والآخرُ يُسمّى ولا يسقط (F4)", () => {
    const fourth = { periodKey: "2026-Q4", label: "الربع الرابع 2026", deadline: "2027-01-31", daysLeft: 20 };
    const item = buildAttention({ ...quiet, vatReturnsDue: [{ ...due, daysLeft: -62 }, fourth] }).find((i) => i.id === "vat-return-due")!;
    expect(item).toMatchObject({ severity: "HIGH", href: "/close/vat?period=2026-Q3", count: 2 });
    expect(item.title).toContain("الربع الثالث 2026");
    expect(item.detail).toContain("الربع الرابع 2026");
  });
  it("وما قدّم لا يظهر", () => {
    expect(buildAttention({ ...quiet, vatReturnsDue: [] }).some((i) => i.id === "vat-return-due")).toBe(false);
  });
  it("سُدِّد للهيئة في موعده ولم يُسجَّل: لا «فات الموعد» بل «سجّل تقديمه» بمبلغه (الربع الثاني ٢٠٢٦)", () => {
    const q2 = { periodKey: "2026-Q2", label: "الربع الثاني 2026", deadline: "2026-07-31", daysLeft: -143, paid: { day: "2026-07-31", amountMinor: 1_420_932 } };
    const items = buildAttention({ ...quiet, vatReturnsDue: [q2] });
    expect(items.some((i) => i.id === "vat-return-due")).toBe(false);
    const item = items.find((i) => i.id === "vat-return-unrecorded")!;
    expect(item).toMatchObject({ severity: "MEDIUM", href: "/close/vat?period=2026-Q2", amountMinor: 1_420_932 });
    expect(item.title).not.toContain("فات");
  });
  it("ربعٌ سُدِّد ولم يُسجَّل لا يُخفي موعدَ ربعٍ بعده لم يُقدَّم (F12 — الربع الرابع ٢٠٢٦)", () => {
    const q2 = { periodKey: "2026-Q2", label: "الربع الثاني 2026", deadline: "2026-07-31", daysLeft: -179, paid: { day: "2026-07-31", amountMinor: 1_420_932 } };
    const q4 = { periodKey: "2026-Q4", label: "الربع الرابع 2026", deadline: "2027-01-31", daysLeft: 5 };
    const items = buildAttention({ ...quiet, vatReturnsDue: [q2, q4] });
    const recorded = items.find((i) => i.id === "vat-return-unrecorded")!;
    expect(recorded).toMatchObject({ severity: "MEDIUM", href: "/close/vat?period=2026-Q2", count: 1, amountMinor: 1_420_932 });
    expect(recorded.detail).not.toContain("الربع الرابع");
    const dueItem = items.find((i) => i.id === "vat-return-due")!;
    expect(dueItem).toMatchObject({ severity: "HIGH", href: "/close/vat?period=2026-Q4", count: 1 });
    expect(dueItem.title).toContain("بعد 5 أيّام");
  });
  it("ربعان سُدِّدا ولم يُسجَّلا، وربعٌ فات: لكلٍّ بندُه وعدُّه", () => {
    const paid = (periodKey: string, label: string) => ({ periodKey, label, deadline: "2026-07-31", daysLeft: -90, paid: { day: "2026-07-30", amountMinor: 100_00 } });
    const items = buildAttention({ ...quiet, vatReturnsDue: [paid("2026-Q1", "الربع الأوّل 2026"), { ...due, daysLeft: -3 }, paid("2026-Q2", "الربع الثاني 2026")] });
    const recorded = items.find((i) => i.id === "vat-return-unrecorded")!;
    expect(recorded.count).toBe(2);
    expect(recorded.detail).toContain("الربع الثاني 2026");
    expect(items.find((i) => i.id === "vat-return-due")).toMatchObject({ severity: "HIGH", href: "/close/vat?period=2026-Q3", count: 1 });
  });
  it("وما يُسمّى بعد الأقدم يُقال معه موعدُه", () => {
    const fourth = { periodKey: "2026-Q4", label: "الربع الرابع 2026", deadline: "2027-01-31", daysLeft: 5 };
    const item = buildAttention({ ...quiet, vatReturnsDue: [{ ...due, daysLeft: -87 }, fourth] }).find((i) => i.id === "vat-return-due")!;
    expect(item.detail).toContain("31 يناير 2027");
  });
});

describe("ردٌّ لعميل لم يُخصم من مبيعات الإقرار", () => {
  const refund = { id: "tx1", label: "عبدالعزيز ضيف الله صالح ا ل شعل", day: "2026-11-26", amountMinor: 10_400_00, periodKey: "2026-Q4" };
  const find = (facts: Partial<AttentionFacts>) => buildAttention({ ...quiet, ...facts }).find((i) => i.id === "customer-refund-unchosen");

  it("يقول المبلغَ والضريبةَ الزائدة (١٥/١١٥) ويفتح إقرار ربعه", () => {
    const item = find({ customerRefundsUnchosen: [refund] });
    expect(item).toMatchObject({ area: "VAT", severity: "MEDIUM", href: "/close/vat?period=2026-Q4", count: 1, amountMinor: 10_400_00 });
    expect(item?.title).toContain("لم يُخصم من مبيعات الإقرار");
    expect(item?.impact).toEqual({ kind: "RECOVERABLE", amountMinor: 135_652 });
    expect(item?.evidence[0]).toMatchObject({ label: refund.label, amountMinor: 10_400_00 });
  });
  it("ويجمع ردَّين في بندٍ واحد بمجموعهما", () => {
    const item = find({ customerRefundsUnchosen: [refund, { ...refund, id: "tx2", amountMinor: 50_00 }] });
    expect(item?.count).toBe(2);
    expect(item?.amountMinor).toBe(10_450_00);
  });
  it("وبلا ردٍّ أو بغياب الحقيقة لا بند", () => {
    expect(find({ customerRefundsUnchosen: [] })).toBeUndefined();
    expect(find({})).toBeUndefined();
  });
});

describe("ملاحظات الشبكة والمتكرّر", () => {
  const base = (): AttentionFacts => ({
    openBlockers: 0, pendingDocuments: 0, duplicatePayments: 0, duplicatePaymentAmountMinor: 0, duplicatePaymentEvidence: [],
    notTaxValidCount: 0, vatAtRiskMinor: 0, vatAtRiskEvidence: [], unknownTaxCount: 0, unknownTaxEvidence: [],
    overdueMinor: 0, overdueSuppliers: [], unclassifiedBankTx: 0, unclassifiedBankAmountMinor: 0, heldBankRows: 0,
    suppliersMissingStatement: [], suppliersWithoutContract: [], invoicesWithoutLines: 0,
    unbackedPaymentCount: 0, unbackedPaymentMinor: 0, unbackedPaymentEvidence: [],
    duplicateExpenses: 0, duplicateExpenseAmountMinor: 0, duplicateExpenseEvidence: [],
    bankGapDays: 0, bankGapRanges: [], bankBalanceDifferenceMinor: null, priceRises: [], priceRiseAnnualMinor: 0,
  });

  it("تسوية لم تصل بند يفتح صفحتها، وتقديرها لا يجمع أثراً", () => {
    const item = buildAttention({ ...base(), missingSettlements: [{ day: "2026-07-20", usualMinor: 900_00 }] })
      .find((i) => i.id === "pos-missing-settlement");
    expect(item?.href).toBe("/money/pos#missing");
    expect(item?.impact).toEqual({ kind: "AT_RISK", amountMinor: null });
    expect(item?.count).toBe(1);
  });

  it("شهرٌ يتّجه إلى خسارة يُقال بما يلزم كلَّ يوم، وحوالةٌ تشبه الباقي من التوزيع تُسأل — وبلا حقيقةٍ لا بند", () => {
    const w = { month: "2026-12", kind: "LOSS" as const, expectedMinor: -4_200_00, needPerDayMinor: 2_200_00, restNeedPerDayMinor: 2_900_00, daysLeft: 11 };
    const items = buildAttention({ ...base(), monthWarning: w, dividendSuspects: [{ day: "2026-12-28", amountMinor: 85_000_00 }] });
    const loss = items.find((i) => i.id === "month-loss");
    expect(loss).toMatchObject({ href: "/finance/target", severity: "HIGH", amountMinor: 4_200_00, impact: { kind: "SLIPPING", amountMinor: 4_200_00 } });
    expect(loss?.action).toContain("2,900");
    expect(items.find((i) => i.id === "dividend-question")).toMatchObject({ href: "/money/owner#dividends", needs: "payment:approve", count: 1 });
    expect(buildAttention({ ...base(), monthWarning: { ...w, kind: "RISK" } }).find((i) => i.id === "month-loss")?.severity).toBe("MEDIUM");
    expect(buildAttention(base()).some((i) => i.id === "month-loss" || i.id === "dividend-question")).toBe(false);
    const missing = [{ sentOn: "2026-12-22", leftMinor: 85_000_00 }];
    expect(buildAttention({ ...base(), dividendMissing: missing }).find((i) => i.id === "dividend-missing")).toMatchObject({ href: "/money/owner#dividends", impact: { amountMinor: 85_000_00 } });
    /* حوالةٌ تشبهه تنتظر جوابه: سؤالٌ واحد لا اثنان */
    expect(buildAttention({ ...base(), dividendMissing: missing, dividendSuspects: [{ day: "2026-12-28", amountMinor: 80_000_00 }] }).some((i) => i.id === "dividend-missing")).toBe(false);
  });

  it("آخرُ السنة: قبلها تذكيرٌ، وليلتَها أوّلُ خطوةٍ في العنوان، ويعود إن حانت بعد أن أُجِّل", () => {
    const steps = [{ id: "foodics-count", title: "اطلب العدّ" }, { id: "till", title: "عُدّ النقد" }];
    const at = (daysLeft: number) => buildAttention({ ...base(), yearEnd: { year: 2026, daysLeft, steps } }).find((i) => i.id === "year-end");
    expect(at(2)).toMatchObject({ severity: "MEDIUM", href: "/close/year", needs: "month:close", count: 2 });
    expect(at(2)?.title).toContain("بعد يومين");
    expect(at(0)).toMatchObject({ severity: "HIGH", title: "إقفال سنة 2026: اطلب العدّ" });
    expect(at(0)?.detail).toContain("عُدّ النقد");
    expect(at(0)?.about).not.toEqual(at(2)?.about);
    expect(buildAttention({ ...base(), yearEnd: null }).some((i) => i.id === "year-end")).toBe(false);
  });

  it("المتكرّر: ما خصم مرّتين يستردّ بمبلغه، والارتفاع وحده بلا مبلغ يستردّ", () => {
    const twice = buildAttention({ ...base(), recurringAnomalies: [{ label: "إنترنت", kind: "TWICE", amountMinor: 460_00, day: "2026-08-09" }] })
      .find((i) => i.id === "recurring-anomalies");
    expect(twice?.impact).toEqual({ kind: "RECOVERABLE", amountMinor: 460_00 });
    const rose = buildAttention({ ...base(), recurringAnomalies: [{ label: "إنترنت", kind: "ROSE", amountMinor: 60_00, day: "2026-08-07" }] })
      .find((i) => i.id === "recurring-anomalies");
    expect(rose?.impact.amountMinor).toBeNull();
    expect(rose?.href).toBe("/money/recurring");
  });

  it("زيادةُ الراتب بندٌ منفصل للمالك وحده، وغيرُها يبقى لكلّ من يرى البنك", () => {
    const items = buildAttention({ ...base(), recurringAnomalies: [
      { label: "فيصل", kind: "ROSE", category: "SALARY", amountMinor: 500_00, day: "2026-08-27" },
      { label: "إنترنت", kind: "ROSE", category: "TELECOM", amountMinor: 60_00, day: "2026-08-07" },
    ] });
    const salary = items.find((i) => i.id === "recurring-anomalies-salary");
    const other = items.find((i) => i.id === "recurring-anomalies");
    expect(salary?.needs).toBe("payroll:view");
    expect(salary?.evidence?.map((e) => e.label)).toEqual(["فيصل"]);
    expect(other?.needs).toBeUndefined();
    expect(other?.evidence?.map((e) => e.label)).toEqual(["إنترنت"]);
  });

  it("بلا وقائع لا بند", () => {
    const ids = buildAttention(base()).map((i) => i.id);
    expect(ids).not.toContain("pos-missing-settlement");
    expect(ids).not.toContain("recurring-anomalies");
  });
});

describe("وثائق تنتهي", () => {
  it("المنتهي حرج، وما في أسبوعه عال، وما في مهلته متوسّط — ويفتح صفحة الوثائق", () => {
    const one = (daysLeft: number) => buildAttention({
      ...quiet,
      expiringObligations: [{ title: "رخصة البلديّة", kindLabel: "رخصة البلديّة", expiresOn: "2026-10-20", daysLeft }],
    }).find((i) => i.id === "obligations-expiring");
    expect(one(-2)?.severity).toBe("CRITICAL");
    expect(one(5)?.severity).toBe("HIGH");
    expect(one(20)?.severity).toBe("MEDIUM");
    expect(one(20)?.href).toBe("/settings/obligations");
    expect(one(20)?.impact).toEqual({ kind: "AT_RISK", amountMinor: null });
  });

  it("بلا وثائق لا بند", () => {
    expect(buildAttention({ ...quiet, expiringObligations: [] }).map((i) => i.id)).not.toContain("obligations-expiring");
  });
});

describe("صورُ الفريق", () => {
  it("تنتظر اعتمادك ببندٍ يفتح قائمتها في صفحة الرفع", () => {
    const item = buildAttention({ ...quiet, teamCaptures: 3 }).find((i) => i.id === "team-captures");
    expect(item?.href).toBe("/upload#team");
    expect(item?.count).toBe(3);
    expect(item?.title).toBe("3 فواتير صوّرها الفريق تنتظر اعتمادك");
  });

  it("الواحدةُ تُقال مفردةً، ولا بندَ بلا صور", () => {
    expect(buildAttention({ ...quiet, teamCaptures: 1 }).find((i) => i.id === "team-captures")?.title).toBe("فاتورة صوّرها الفريق تنتظر اعتمادك");
    expect(buildAttention({ ...quiet, teamCaptures: 0 }).map((i) => i.id)).not.toContain("team-captures");
  });
});

describe("فحوصُ الصباح في «يحتاج قرارك»", () => {
  const findings = [
    { month: "2026-08", figure: "عليك للمورّدين في آخر الشهر", sealedMinor: 10_000_00, nowMinor: 10_230_00 },
    { month: "2026-08", figure: "رصيد ختام الحساب الجاري", sealedMinor: 5_000_00, nowMinor: null },
  ];

  it("أرقامُ شهرٍ مقفل تغيّرت: بندٌ واحد يسمّي الشهرَ والرقمَ وقيمتيه — والمجهولُ «غير معروف»", () => {
    const items = buildAttention({ ...quiet, sealDrift: { checkedAt: "اليوم 05:31", findings } });
    const item = items.find((i) => i.id === "sealed-month-drift");
    expect(item?.title).toBe("أرقام شهر مقفل تغيّرت بعد إقفاله");
    expect(item?.detail).toContain("عليك للمورّدين في آخر الشهر");
    expect(item?.detail).toContain("عند الإقفال 10,000.00 · الآن 10,230.00");
    expect(item?.evidence[1].sub).toBe("عند الإقفال 5,000.00 · الآن غير معروف");
    expect(item?.count).toBe(2);
    /* تنبيهٌ لا مبلغَ ضائع: الأثرُ لا يُخترَع، والبصمةُ تتغيّر إن تحرّك رقمٌ آخر */
    expect(item?.impact).toEqual({ kind: "BLOCKED", amountMinor: null });
    expect(item?.amountMinor).toBe(230_00 + 1);
    expect(item?.needs).toBe("month:close");
    expect(items.filter((i) => i.id === "sealed-month-drift")).toHaveLength(1);
  });

  it("لا فرق ولا فحص: لا بند", () => {
    expect(buildAttention({ ...quiet, sealDrift: { checkedAt: "اليوم", findings: [] } }).some((i) => i.id === "sealed-month-drift")).toBe(false);
    expect(buildAttention({ ...quiet, sealDrift: null }).some((i) => i.id === "sealed-month-drift")).toBe(false);
  });

  it("رصيدُ القراءة الذكيّة ينفد — بمبلغه، وأشدّ إن قال المزوّد إنّه لا يكفي", () => {
    const low = buildAttention({ ...quiet, aiBalanceLow: { display: "3.20 USD", available: true, checkedAt: "اليوم 05:31" } })
      .find((i) => i.id === "ai-balance-low");
    expect(low?.title).toBe("رصيد القراءة الذكيّة ينفد");
    expect(low?.detail).toContain("3.20 USD");
    expect(low?.severity).toBe("HIGH");
    const out = buildAttention({ ...quiet, aiBalanceLow: { display: "0.00 USD", available: false, checkedAt: "اليوم" } })
      .find((i) => i.id === "ai-balance-low");
    expect(out?.severity).toBe("CRITICAL");
    expect(buildAttention({ ...quiet, aiBalanceLow: null }).some((i) => i.id === "ai-balance-low")).toBe(false);
  });
});

it("فرقٌ ثانٍ يُقال بعدده مذكَّراً", () => {
  const item = buildAttention({
    ...quiet,
    sealDrift: { checkedAt: "اليوم", findings: [
      { month: "2026-08", figure: "ضريبة المخرجات", sealedMinor: 1, nowMinor: 2 },
      { month: "2026-08", figure: "ضريبة المدخلات", sealedMinor: 1, nowMinor: 3 },
    ] },
  }).find((i) => i.id === "sealed-month-drift");
  expect(item?.detail).toContain("، ورقم واحد غيره");
});

describe("missingFilesTitle", () => {
  it("الصفةُ والضميرُ يتبعان العدد", () => {
    expect(missingFilesTitle(1)).toBe("مستند مسجّل غاب ملفه من الدرايف");
    expect(missingFilesTitle(2)).toBe("مستندان مسجّلان غاب ملفّاهما من الدرايف");
    expect(missingFilesTitle(4)).toBe("4 مستندات مسجّلة غابت ملفاتها من الدرايف");
    expect(missingFilesTitle(12)).toBe("12 مستنداً مسجّلاً غابت ملفاته من الدرايف");
  });
});

describe("فاتورةٌ تاريخُها بعد اليوم", () => {
  it("بندٌ يفتح تصحيحَ تاريخها ويقول مبلغها", () => {
    const [item] = buildAttention({ ...quiet, futureInvoices: [{ label: "نادك · 234", sub: "بتاريخ 10 نوفمبر 2026", href: "/purchases/invoices/x#fix", amountMinor: 10466 }] });
    expect(item.id).toBe("future-invoices");
    expect(item.title).toBe("فاتورة واحدة تاريخها بعد اليوم");
    expect(item.href).toBe("/purchases/invoices/x#fix");
    expect(item.impact.amountMinor).toBe(10466);
  });

  it("ولا بندَ بلا فاتورةٍ كهذه", () => {
    expect(ids({ futureInvoices: [] })).not.toContain("future-invoices");
  });
});

describe("رسائل الفريق من TPH Team", () => {
  const pay = { unlinkedSalary: { count: 0, amountMinor: 0 }, unreviewedCheckins: 0, missingRates: [] as string[], owed: null };
  it("لا بند بلا رسائل جديدة", () => {
    expect(ids({ payroll: { ...pay, unreadMessages: { count: 0, complaints: 0 } } })).not.toContain("team-messages");
  });
  it("رسالةٌ جديدة تفتح صفحة الرسائل، والشكوى أعلى", () => {
    const [one] = buildAttention({ ...quiet, payroll: { ...pay, unreadMessages: { count: 1, complaints: 0 } } }).filter((i) => i.id === "team-messages");
    expect(one.href).toBe("/payroll/messages");
    expect(one.severity).toBe("MEDIUM");
    expect(one.needs).toBe("payroll:view");
    const [many] = buildAttention({ ...quiet, payroll: { ...pay, unreadMessages: { count: 3, complaints: 2 } } }).filter((i) => i.id === "team-messages");
    expect(many.severity).toBe("HIGH");
    expect(many.title).toBe("3 رسائل جديدة من الفريق، منها شكويان");
  });
});

describe("صنفٌ يُشترى ولا يصرفه فودكس", () => {
  it("يُقال بمجموع ما اشتُري ويُسكَت صنفاً صنفاً، ولا يُقال بلا أصناف", () => {
    expect(ids({ foodicsUnconsumed: [] })).not.toContain("foodics-unconsumed");
    const [item] = buildAttention({ ...quiet, foodicsUnconsumed: [
      { productId: "p1", name: "تشيز مدريد", boughtMinor: 693_000, invoices: 29, key: "foodics-unsold:p1" },
      { productId: "p2", name: "حليب شوفان", boughtMinor: 23_478, invoices: 3, key: "foodics-unsold:p2" },
    ] });
    expect(item.id).toBe("foodics-unconsumed");
    expect(item.count).toBe(2);
    expect(item.detail).toContain("7,164.78");
    expect(item.evidence?.map((e) => e.signalKey)).toEqual(["foodics-unsold:p1", "foodics-unsold:p2"]);
  });
});

describe("صنفٌ غاب عن البيع", () => {
  const yemen = { key: "item-absent:V60%20Yemen:2026-12-08", name: "V60 Yemen", lastDay: "2026-12-08", missedMilli: 43_400 };
  it("يُقال بيوم آخر بيعه وكم كان يُنتظر منه، ويُسكَت صنفاً صنفاً، ولا يُجزم بأنّه نفد", () => {
    expect(ids({ itemsAbsent: [] })).not.toContain("items-absent");
    const [item] = buildAttention({ ...quiet, itemsAbsent: [yemen] });
    expect(item).toMatchObject({ id: "items-absent", href: "/finance/menu#absent", count: 1, needs: "amounts:view", impact: { kind: "SLIPPING", amountMinor: null } });
    expect(item.title).toContain("V60 Yemen");
    expect(item.title).not.toContain("نفد");
    expect(item.evidence?.[0]).toMatchObject({ signalKey: yemen.key });
    expect(item.evidence?.[0].sub).toContain("نحو 43");
    const [two] = buildAttention({ ...quiet, itemsAbsent: [yemen, { ...yemen, key: "item-absent:Dolce:2026-12-11", name: "Dolce" }] });
    expect(two.count).toBe(2);
  });
});

describe("صنفٌ يُباع ورفُّه فارغٌ في الحساب", () => {
  const milk = { key: "past-empty:p1:2026-10-24", productId: "p1", name: "حليب", baseUnit: "L" as const, countDay: "2026-10-24", countedMilli: 21_000, beyondMilli: 18_000, days: 4, last: null };
  it("يُسأل عن فاتورته أو عدّه ولا يُقال «نفد»، ويُسكَت صنفاً صنفاً", () => {
    expect(ids({ pastEmpty: [] })).not.toContain("sold-past-empty");
    const [one] = buildAttention({ ...quiet, pastEmpty: [milk] });
    expect(one).toMatchObject({ id: "sold-past-empty", count: 1, href: "/inventory/items/p1", impact: { kind: "BLOCKED", amountMinor: null } });
    expect(`${one.title} ${one.detail}`).not.toContain("نفد");
    expect(one.evidence?.[0].signalKey).toBe(milk.key);
    const [two] = buildAttention({ ...quiet, pastEmpty: [milk, { ...milk, key: "past-empty:p2:2026-10-24", productId: "p2", name: "سيرب" }] });
    expect(two).toMatchObject({ count: 2, href: "/inventory/order#recount" });
  });
});

describe("تكلفةٌ في فودكس تخالف آخر فاتورة", () => {
  const cups = { productId: "p1", name: "كاسات ١٢ اونص", packUnit: "كرتون", foodicsMinor: 18_750, invoiceMinor: 16_875, monthlyMinor: 12_694, key: "foodics-cost:p1:18750:16875" };
  it("يُقال بالرقمين وأثرِه في الشهر، ويُسكَت صنفاً صنفاً", () => {
    expect(ids({ foodicsCostStale: [] })).not.toContain("foodics-cost-stale");
    const [item] = buildAttention({ ...quiet, foodicsCostStale: [cups] });
    expect(item.id).toBe("foodics-cost-stale");
    expect(item.title).toContain("كاسات ١٢ اونص");
    expect(item.detail).toContain("126.94");
    expect(item.evidence?.[0]).toMatchObject({ sub: "في فودكس 187.50 لكل كرتون · آخر فاتورة 168.75", signalKey: cups.key });
  });
  it("وما يزيد وما ينقص لا يُلغي أحدُهما الآخر في المجموع", () => {
    const [item] = buildAttention({ ...quiet, foodicsCostStale: [cups, { ...cups, productId: "p2", name: "ديكاف", monthlyMinor: -8_624, key: "foodics-cost:p2:1:2" }] });
    expect(item.count).toBe(2);
    expect(item.detail).toContain("213.18");
  });
});

describe("جرد الأسبوع المتأخّر في «يحتاج قرارك»", () => {
  it("المسوّدةُ تُقال «مفتوح ولم يُقفل»، ومن خمسة أيّام عالية", async () => {
    const { buildAttention } = await import("./attention");
    const item = buildAttention({ ...quiet, lateCount: { weekStart: "2026-11-15", weekEnd: "2026-11-21", daysLate: 5, draft: true } }).find((i) => i.id === "inventory-count-late");
    expect(item?.actionLabel).toBe("أكمل الجرد");
    expect(item?.title).toBe("جرد أسبوع 15–21 نوفمبر مفتوح ولم يُقفل");
    expect(item?.severity).toBe("HIGH");
  });
});

describe("صنفٌ جديد من مورّد المخزون لم يدخل الجرد", () => {
  const cups = { supplierName: "مصنع الكوب الذهبي", displayName: "اوز - ذا بوبليك هاوس 12 دبل DW 12oz", firstDay: "2026-12-10", invoiceNumber: "INV269017", valueMinor: 8_606_25 };

  it("لا بند بلا جديد", () => {
    expect(ids({ stockLinksNew: [] })).not.toContain("stock-links-new");
  });

  it("بندٌ واحد يُسمّى باسمه ومورّده، ويفتح «جديد» في الربط بمبلغه", () => {
    const item = buildAttention({ ...quiet, stockLinksNew: [cups] }).find((i) => i.id === "stock-links-new")!;
    expect(item.title).toContain("مصنع الكوب الذهبي");
    expect(item.href).toBe("/finance/stock/links?view=new");
    expect(item.impact).toEqual({ kind: "UNATTRIBUTED", amountMinor: 8_606_25 });
    expect(item.evidence[0].sub).toContain("INV269017");
    expect(item.needs).toBe("amounts:view");
  });

  it("وأكثرُ من بند يُعدّ ويُجمع", () => {
    const item = buildAttention({ ...quiet, stockLinksNew: [cups, { ...cups, displayName: "غطا 12 اونز", valueMinor: 500_00 }] }).find((i) => i.id === "stock-links-new")!;
    expect(item.count).toBe(2);
    expect(item.amountMinor).toBe(8_606_25 + 500_00);
  });
});

describe("خرج من الرفّ أكثرُ من المعتاد", () => {
  const x = (productId: string, minor: number, to = "2026-12-19") => ({ productId, name: `بن ${productId}`, from: "2026-12-13", to, counts: 5, left: "4.44 كيلو", usual: "3.5 كيلو", beyond: "0.95 كيلو", minor });
  const item = (...rows: ReturnType<typeof x>[]) => buildAttention({ ...quiet, beyondUsual: rows })[0];
  it("واحدٌ يُسمّى ويفتح صفحته، واثنان يُعدّان ويُجمع أثرُهما", () => {
    expect(ids({ beyondUsual: [] })).toEqual([]);
    expect(item(x("a", 8_338))).toMatchObject({ id: "count-beyond-usual", title: "خرج 0.95 كيلو من «بن a» زيادة على المعتاد", href: "/inventory/items/a", needs: "inventory:count" });
    expect(item(x("a", 8_338), x("b", 9_000))).toMatchObject({ title: "صنفان خرج منها في الجرد الأخير أكثر من المعتاد", impact: { kind: "AT_RISK", amountMinor: 17_338 } });
  });
  it("و«علمت به» على جردٍ لا تُسكت الجردَ الذي بعده", () => {
    expect(item(x("a", 8_338)).about).not.toEqual(item(x("a", 8_338, "2026-12-26")).about);
  });
});

describe("من ترك العمل وبقي له", () => {
  const pay = { unlinkedSalary: { count: 0, amountMinor: 0 }, unreviewedCheckins: 0, missingRates: [] as string[], owed: null };
  const one = { id: "e1", name: "موظف", leftOn: "2026-12-06", month: "2026-12", remainingMinor: 891_63 };
  it("يُقال بمبلغه وموعديه، ويفتح تصفيته في شهر خروجه", () => {
    const [item] = buildAttention({ ...quiet, payroll: { ...pay, leavers: [one] } }).filter((i) => i.id === "payroll-leaver");
    expect(item.title).toBe("موظف ترك العمل 6 ديسمبر 2026 وبقي له 891.63 ريال");
    expect(item.detail).toContain("13 ديسمبر 2026");
    expect(item.detail).toContain("20 ديسمبر 2026");
    expect([item.href, item.needs]).toEqual(["/payroll/employee/e1?month=2026-12#settle", "payroll:view"]);
  });
  it("واثنان بمجموعهما، ولا بندَ بلا أحد", () => {
    const [item] = buildAttention({ ...quiet, payroll: { ...pay, leavers: [one, { ...one, id: "e2", remainingMinor: 100_00 }] } }).filter((i) => i.id === "payroll-leaver");
    expect(item.title).toContain("991.63");
    expect(item.count).toBe(2);
    expect(ids({ payroll: { ...pay, leavers: [] } })).not.toContain("payroll-leaver");
  });
});
