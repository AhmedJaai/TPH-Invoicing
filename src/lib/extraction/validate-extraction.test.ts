import { describe, expect, it } from "vitest";
import { findConflicts, describeConflicts, deriveAmounts } from "./validate-extraction";
import type { ExtractionResult } from "./schema";

/** فاتورة سليمة يُبنى عليها، فيظهر أثر كل تعديل وحده. */
function invoice(over: Partial<ExtractionResult> = {}): ExtractionResult {
  return {
    documentKind: "TAX_INVOICE",
    supplierNameAr: "مؤسسة أوراق الزيتون",
    supplierNameEn: "Olive Leaves",
    sellerVatNumber: "310445566700003",
    sellerCrNumber: "4030112233",
    buyerNameAr: "مؤسسة ذا بوبليك هاوس",
    buyerVatNumber: "310007971600003",
    invoiceNumber: "OL-2026-0418",
    invoiceDate: "2026-08-14",
    subtotalAmount: "1000.00",
    vatAmount: "150.00",
    discountAmount: "",
    chargesAmount: "",
    totalAmount: "1150.00",
    beneficiaryName: "",
    lines: [],
    openingBalance: "",
    closingBalance: "",
    statementLines: [],
    confidence: {
      documentKind: 1, supplierName: 1, invoiceNumber: 1,
      invoiceDate: 1, amounts: 1, vatNumbers: 1,
    },
    notes: "",
    ...over,
  };
}

describe("التحقّق من القراءة", () => {
  it("الفاتورة المستقيمة لا تعارض فيها", () => {
    expect(findConflicts(invoice())).toEqual([]);
  });

  it("يكشف أنّ الإجمالي لا يساوي الصافي زائد الضريبة", () => {
    const c = findConflicts(invoice({ totalAmount: "1200.00" }));
    expect(c.map((x) => x.code)).toContain("TOTAL_NOT_SUM");
  });

  it("الخصمُ المطبوع بعد الضريبة يسدّ الفرق — لا تعارض", () => {
    /* ١٠٠٠ + ١٥٠ − ٥٠ = ١١٠٠ */
    expect(findConflicts(invoice({ totalAmount: "1100.00", discountAmount: "50.00" }))).toEqual([]);
    expect(findConflicts(invoice({ totalAmount: "1100.00", discountAmount: "20.00" })).map((x) => x.code)).toContain("TOTAL_NOT_SUM");
  });

  it("يتسامح بريالٍ — المورّد يُسقط كسور الريال والمطبوع هو الملزِم", () => {
    /* ١٠٠٠ + ١٥٠ = ١١٥٠، والمطبوع ١١٤٩: فرقُ ريالٍ واحد */
    expect(findConflicts(invoice({ totalAmount: "1149.00" }))).toEqual([]);
  });

  it("سطورٌ زائدة بلغ مجموعُها الإجماليَّ مصادفةً تُكشف — وما لم يُحسَم من خاناته يحتمل الشمول", () => {
    const line = (check?: "BALANCED") => ({ description: "لاتيه", quantity: "1", unitPrice: "575.00", lineTotal: "575.00", ...(check ? { check } : {}) });
    expect(findConflicts(invoice({ lines: [line("BALANCED"), line("BALANCED")] })).map((x) => x.code)).toContain("LINES_NOT_SUBTOTAL");
    expect(findConflicts(invoice({ lines: [line(), line()] }))).toEqual([]);
  });

  it("يكشف نسبة ضريبةٍ تخالف ١٥٪", () => {
    const c = findConflicts(
      invoice({ subtotalAmount: "1000.00", vatAmount: "50.00", totalAmount: "1050.00" }),
    );
    expect(c.map((x) => x.code)).toContain("VAT_RATE_ODD");
  });

  it("يكشف بنداً حاصلُ ضربه لا يوافق مجموعه", () => {
    const c = findConflicts(
      invoice({
        lines: [{ description: "بنّ", quantity: "12", unitPrice: "85.00", lineTotal: "900.00" }],
      }),
    );
    expect(c.map((x) => x.code)).toContain("LINE_MATH");
  });

  it("يكشف مجموع بنودٍ لا يوافق الصافي", () => {
    const c = findConflicts(
      invoice({
        subtotalAmount: "1000.00",
        lines: [{ description: "بنّ", quantity: "1", unitPrice: "400.00", lineTotal: "400.00" }],
      }),
    );
    expect(c.map((x) => x.code)).toContain("LINES_NOT_SUBTOTAL");
  });

  it("يكشف تاريخاً لا يُفهَم — وما يفهمه الخادم بصيغةٍ أخرى لا يُدفع نداءٌ لإعادته", () => {
    expect(findConflicts(invoice({ invoiceDate: "منتصف أغسطس" })).map((x) => x.code)).toContain("DATE_INVALID");
    expect(findConflicts(invoice({ invoiceDate: "2026-02-30" })).map((x) => x.code)).toContain("DATE_INVALID");
    expect(findConflicts(invoice({ invoiceDate: "14/08/2026" }))).toEqual([]);
  });

  it("التاريخ الهجريّ المنقول كما طُبع لا يُعاد عنه السؤال — لا يُدفَع النموذج إلى تحويله", () => {
    expect(findConflicts(invoice({ invoiceDate: "1448-03-05" }), { today: "2026-10-07" })).toEqual([]);
  });

  it("يومٌ وشهرٌ مقلوبان: «03-12-2026» من نادك قُرئت ١٢ مارس ورُفعت ٣ ديسمبر", () => {
    const ctx = { today: "2026-12-03" };
    const hit = findConflicts(invoice({ invoiceDate: "2026-03-12" }), ctx);
    expect(hit.map((x) => x.code)).toEqual(["DATE_IMPLAUSIBLE"]);
    expect(hit[0].message).toContain("2026-12-03");
    /* فاتورةُ الأسبوع الماضي وفاتورةُ مايو الحقيقيّة لا يُسأل عنهما */
    expect(findConflicts(invoice({ invoiceDate: "2026-11-25" }), ctx)).toEqual([]);
    expect(findConflicts(invoice({ invoiceDate: "2026-05-07" }), ctx)).toEqual([]);
    /* يومٌ فوق ١٢ لا يُقلب، والمتساويان لا مقلوب لهما */
    expect(findConflicts(invoice({ invoiceDate: "2026-03-13" }), ctx)).toEqual([]);
    expect(findConflicts(invoice({ invoiceDate: "2026-03-03" }), ctx)).toEqual([]);
    /* غاناش: ٨ يونيو صحيحٌ رُفع مع الأرشيف ٢ أكتوبر — مقلوبُه ٥ سبتمبر ليس «قريباً» */
    expect(findConflicts(invoice({ invoiceDate: "2026-06-08" }), { today: "2026-10-02" })).toEqual([]);
    /* مقلوبٌ بعد اليوم ليس أقربَ إليه */
    expect(findConflicts(invoice({ invoiceDate: "2026-04-12" }), { today: "2026-12-03" })).toEqual([]);
  });

  it("تاريخٌ صحيحٌ في التقويم وليس معقولاً: بعد اليوم أو أقدم من سنةٍ ونصف", () => {
    const ctx = { today: "2026-10-07" };
    expect(findConflicts(invoice({ invoiceDate: "2062-09-13" }), ctx).map((x) => x.code)).toEqual(["DATE_IMPLAUSIBLE"]);
    expect(findConflicts(invoice({ invoiceDate: "2016-09-13" }), ctx).map((x) => x.code)).toEqual(["DATE_IMPLAUSIBLE"]);
    expect(findConflicts(invoice({ invoiceDate: "2026-10-07" }), ctx)).toEqual([]);
    expect(findConflicts(invoice({ invoiceDate: "2025-04-08" }), ctx)).toEqual([]);
    /* بلا «اليوم» لا يُحكم */
    expect(findConflicts(invoice({ invoiceDate: "2062-09-13" }))).toEqual([]);
  });

  it("رقمُ البائع الضريبيّ: شكلُه، وألّا يكون رقمَنا", () => {
    const ctx = { companyVat: "310007971600003" };
    expect(findConflicts(invoice({ sellerVatNumber: "31012239350000" }), ctx).map((x) => x.code)).toEqual(["VAT_FORMAT"]);
    expect(findConflicts(invoice({ sellerVatNumber: "310007971600003" }), ctx).map((x) => x.code)).toEqual(["PARTIES_SWAPPED"]);
    expect(findConflicts(invoice({ sellerVatNumber: "310122393500003" }), ctx)).toEqual([]);
    expect(findConflicts(invoice({ sellerVatNumber: "" }), ctx)).toEqual([]);
  });

  it("كمّيّةٌ بأرقامٍ عربيّة يُفحص حسابُ سطرها — وبأعدادٍ صحيحة", () => {
    const line = (quantity: string, lineTotal: string) =>
      findConflicts(invoice({ lines: [{ description: "بن", quantity, unitPrice: "45.00", lineTotal }] })).map((x) => x.code);
    expect(line("٢", "95.00")).toContain("LINE_MATH");
    expect(line("٢", "90.00")).not.toContain("LINE_MATH");
    expect(line("١٢٫٥", "562.50")).not.toContain("LINE_MATH");
    expect(line("2.5 كجم", "112.50")).not.toContain("LINE_MATH");
  });

  it("بنودٌ إجماليُّها شاملٌ الضريبة لا تُعدّ تعارضاً — والخطأُ الحقيقيّ يبقى مكشوفاً", () => {
    /* من فاتورةٍ وصلت من الباريستا: ٥ × ١٠٠ = ٥٧٥، و٣ × ١٣٢ = ٤٥٥٫٤٠، والصافي ٨٩٦ */
    const inclusive = invoice({
      subtotalAmount: "896.00", vatAmount: "134.40", totalAmount: "1030.40",
      lines: [
        { description: "Cheesecake", quantity: "5", unitPrice: "100.00", lineTotal: "575.00" },
        { description: "Chocolate Cake", quantity: "3", unitPrice: "132.00", lineTotal: "455.40" },
      ],
    });
    expect(findConflicts(inclusive)).toEqual([]);

    const wrong = invoice({
      subtotalAmount: "896.00", vatAmount: "134.40", totalAmount: "1030.40",
      lines: [{ description: "Cheesecake", quantity: "5", unitPrice: "100.00", lineTotal: "540.00" }],
    });
    expect(findConflicts(wrong).map((x) => x.code)).toEqual(["LINE_MATH", "LINES_NOT_SUBTOTAL"]);
  });

  it("يكشف مبلغاً لا يُقرأ", () => {
    const c = findConflicts(invoice({ totalAmount: "غير واضح" }));
    expect(c.map((x) => x.code)).toContain("AMOUNT_UNREADABLE");
  });

  it("المجهول ليس تعارضاً — الحقل الفارغ لم يُقرأ ولا يُحاسَب", () => {
    expect(
      findConflicts(invoice({ subtotalAmount: "", vatAmount: "", totalAmount: "" })),
    ).toEqual([]);
  });

  /*
    الكشف والإيصال لا تُفرَض عليهما معادلة الفاتورة.

    الكشف مجموعُ حركاتٍ لا فاتورة، والإيصال مبلغٌ واحد محوَّل. وفرضُها
    عليهما يُنتج تعارضاً كاذباً يُعيد سؤال النموذج بلا سبب — وذلك كلفةٌ
    ووقتٌ على شيءٍ صحيح.
  */
  it("لا تُفرَض معادلة الفاتورة على كشف الحساب", () => {
    expect(
      findConflicts(invoice({ documentKind: "STATEMENT", totalAmount: "9999.00" })),
    ).toEqual([]);
  });

  it("ولا على إيصال التحويل", () => {
    expect(
      findConflicts(invoice({ documentKind: "RECEIPT", totalAmount: "9999.00" })),
    ).toEqual([]);
  });

  it("لا يزيد على ثلاثة تعارضات — الرسالة الطويلة تُشتّت كما يُشتّت المخطّط الضخم", () => {
    const many = findConflicts(
      invoice({
        invoiceDate: "خطأ",
        totalAmount: "5000.00",
        lines: Array.from({ length: 6 }, (_, i) => ({
          description: `بند ${i}`, quantity: "2", unitPrice: "10.00", lineTotal: "99.00",
        })),
      }),
    );
    expect(many.length).toBeLessThanOrEqual(3);
  });

  it("سؤال الإعادة يسمّي الحقول المختلّة وحدها", () => {
    const text = describeConflicts(findConflicts(invoice({ totalAmount: "1200.00" })));
    expect(text).toContain("subtotalAmount");
    expect(text).toContain("totalAmount");
    /* ولا يُطلَب تصحيحٌ — يُطلَب نقلُ ما هو مطبوع */
    expect(text).toContain("لا تحسب");
  });
});

describe("اشتقاق الصافي", () => {
  it("يُشتقّ حين يغيب والإجمالي والضريبة معلومان", () => {
    const r = deriveAmounts(invoice({ subtotalAmount: "", vatAmount: "150.00", totalAmount: "1150.00" }));
    expect(r.subtotalAmount).toBe("1000.00");
  });

  it("والفاتورة بلا ضريبة صافيها إجماليها — وهي ٥٦ فاتورة في الأرشيف", () => {
    const r = deriveAmounts(invoice({ subtotalAmount: "", vatAmount: "0.00", totalAmount: "280.00" }));
    expect(r.subtotalAmount).toBe("280.00");
  });

  it("ولا يُمَسّ صافٍ مقروء", () => {
    const r = deriveAmounts(invoice({ subtotalAmount: "999.00", vatAmount: "150.00", totalAmount: "1150.00" }));
    expect(r.subtotalAmount).toBe("999.00");
  });

  it("ولا يُشتقّ من مجهول — المجهول ليس صفراً", () => {
    expect(deriveAmounts(invoice({ subtotalAmount: "", vatAmount: "", totalAmount: "1150.00" })).subtotalAmount).toBe("");
    expect(deriveAmounts(invoice({ subtotalAmount: "", vatAmount: "150.00", totalAmount: "" })).subtotalAmount).toBe("");
  });

  it("ولا يُشتقّ صافٍ سالب — ضريبةٌ تفوق الإجمالي قراءةٌ خاطئة لا حساب", () => {
    const r = deriveAmounts(invoice({ subtotalAmount: "", vatAmount: "2000.00", totalAmount: "1150.00" }));
    expect(r.subtotalAmount).toBe("");
  });
});

describe("هيئةُ رقم الفاتورة عند المورّد", () => {
  const memory = { invoiceNumbers: ["85803", "85411", "84990", "84120"], items: [], known: [] };
  const codes = (number: string, documentText: string | null = null, m: typeof memory | null = memory) =>
    findConflicts(invoice({ invoiceNumber: number }), { memory: m, documentText }).filter((c) => c.fields.includes("invoiceNumber"));

  it("مود القهوة: «N40933» رقمُ الماكينة لا رقمُ الطلب — ويُعرَض ما في النصّ على الهيئة", () => {
    const [c] = codes("N40933", "الرقم التسلسلي N40933 طلب :86012 المجموع 1540.00");
    expect(c.code).toBe("NUMBER_SHAPE");
    expect(c.message).toContain("86012");
    expect(c.message).not.toContain("1540");
  });

  it("خانةٌ سقطت: «8909» عند من أرقامُه خمس", () => expect(codes("8909")).toHaveLength(1));
  it("والموافقُ لا يُسأل عنه", () => expect(codes("86012")).toEqual([]));
  it("والعدّادُ إذا جاوز آخرَ خانته ليس خطأ", () =>
    expect(codes("10012", null, { invoiceNumbers: ["9987", "9971", "9950"], items: [], known: [] })).toEqual([]));
  it("ومن لا نعرف له ثلاثة أرقامٍ لا يُحكم على هيئته", () =>
    expect(codes("N40933", null, { invoiceNumbers: ["85803"], items: [], known: [] })).toEqual([]));

  it("رقمٌ من ذاكرتنا لا أثرَ له في الورقة: قد يكون نُسخ منها", () => {
    expect(codes("85803", "طلب :86012").map((c) => c.code)).toEqual(["NUMBER_COPIED"]);
    expect(codes("85803", "طلب :85803")).toEqual([]);
    /* بلا نصٍّ لا يُتّهم */
    expect(codes("85803")).toEqual([]);
  });
});

describe("بندٌ محسومٌ من خاناته", () => {
  const cells = { quantity: "4", packSize: "", unitPrice: "70.00", unitPriceWithVat: "", lineDiscount: "", lineNet: "200.00", lineVat: "", lineGross: "" };
  const l = { description: "بنّ", quantity: "4", unitPrice: "70.00", lineTotal: "200.00", cells };

  it("ما لم يستقم يُعاد عنه السؤالُ بخاناته كما نُسخت", () => {
    const [c] = findConflicts(invoice({ subtotalAmount: "200.00", vatAmount: "30.00", totalAmount: "230.00", lines: [{ ...l, check: "PRINTED" }] }));
    expect(c.code).toBe("LINE_MATH");
    expect(c.message).toContain("السعر «70.00»");
    expect(c.message).toContain("الصافي «200.00»");
  });

  it("وما استقام بخصم سطره لا يُتّهم ضربُه", () => {
    expect(findConflicts(invoice({
      subtotalAmount: "200.00", vatAmount: "30.00", totalAmount: "230.00",
      lines: [{ ...l, lineDiscount: "80.00", check: "PROVEN" }],
    }))).toEqual([]);
  });
});
