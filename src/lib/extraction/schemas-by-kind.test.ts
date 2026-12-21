import { describe, expect, it } from "vitest";
import {
  absentFieldsFor, classifierSchema, fieldCount, invoiceExtractionSchema,
  hasInvoiceLines, readingFrom, receiptExtractionSchema, schemaFor, statementExtractionSchema, widen,
} from "./schemas-by-kind";
import { extractionSchema } from "./schema";
import { solveReading } from "./solve-reading";

describe("schemaFor", () => {
  it("الكشف يأخذ مخطّط الكشف", () => {
    expect(schemaFor("STATEMENT")).toBe(statementExtractionSchema);
  });

  it("الإيصالان يأخذان مخطّط الإيصال", () => {
    expect(schemaFor("RECEIPT")).toBe(receiptExtractionSchema);
    expect(schemaFor("CASH_RECEIPT")).toBe(receiptExtractionSchema);
  });

  it("الفاتورة وعرض السعر والمبدئية بمخطّط الفاتورة — شكلها واحد", () => {
    for (const k of ["TAX_INVOICE", "SIMPLIFIED_INVOICE", "QUOTATION", "PROFORMA"] as const) {
      expect(schemaFor(k)).toBe(invoiceExtractionSchema);
    }
  });
});

describe("التخصيص يختصر ما يُسأل عنه", () => {
  it("مخطّط الفاتورة أصغر من المخطّط الجامع", () => {
    const shared = Object.keys(extractionSchema.shape).length;
    expect(fieldCount("TAX_INVOICE")).toBeLessThan(shared);
  });

  it("الإيصال أصغرها — فهو أقلّها حقولاً في الواقع", () => {
    expect(fieldCount("RECEIPT")).toBeLessThan(fieldCount("TAX_INVOICE"));
  });

  it("لا يُسأل عن أرصدة كشفٍ في فاتورة", () => {
    const keys = Object.keys(invoiceExtractionSchema.shape);
    expect(keys).not.toContain("openingBalance");
    expect(keys).not.toContain("statementLines");
  });

  it("ولا عن بنود فاتورةٍ في كشف", () => {
    const keys = Object.keys(statementExtractionSchema.shape);
    expect(keys).not.toContain("lines");
    expect(keys).not.toContain("buyerVatNumber");
  });

  it("ولا عن مورّدٍ في إيصال — المستفيد يخالفه غالباً", () => {
    const keys = Object.keys(receiptExtractionSchema.shape);
    expect(keys).toContain("beneficiaryName");
    expect(keys).not.toContain("supplierNameAr");
  });
});

describe("المصنِّف", () => {
  it("يسأل ما هو وممّن — والبائعُ لاستحضار ما نعرفه عنه، لا رقمَ ولا مبلغ", () => {
    expect(Object.keys(classifierSchema.shape)).toEqual([
      "documentKind", "confidence", "reason", "supplierNameAr", "supplierNameEn", "sellerVatNumber",
    ]);
  });

  it("وسكوتُه عن البائع لا يُسقط التصنيف", () => {
    const r = classifierSchema.safeParse({ documentKind: "TAX_INVOICE", confidence: 0.9, reason: "" });
    expect(r.success && r.data.sellerVatNumber).toBe("");
  });

  it("يقبل تصنيفاً صالحاً", () => {
    const r = classifierSchema.safeParse({
      documentKind: "TAX_INVOICE", confidence: 0.9, reason: "تحمل رقمنا الضريبي",
    });
    expect(r.success).toBe(true);
  });

  it("يرفض نوعاً مخترَعاً", () => {
    const r = classifierSchema.safeParse({
      documentKind: "SOMETHING", confidence: 1, reason: "",
    });
    expect(r.success).toBe(false);
  });
});

describe("التوسيع إلى الشكل الكامل", () => {
  /*
    `schemas-by-kind.ts` كان مكتوباً ومختبَراً ولا يستدعيه أحد: يُطلَب
    المخطّط الضخم لكلّ شيء. والتوسيع هو ما جعل استعمالَه ممكناً بلا
    تغيير كل ما بعده.
  */
  it("الفاتورة تُوسَّع فتُقبَل في المخطّط الكامل", () => {
    const wide = widen("TAX_INVOICE", {
      supplierNameAr: "أوراق الزيتون", supplierNameEn: "", sellerVatNumber: "310000000000003",
      sellerCrNumber: "", buyerNameAr: "ذا بوبليك هاوس", buyerVatNumber: "310007971600003",
      invoiceNumber: "260342", invoiceDate: "2026-08-10",
      subtotalAmount: "1000.00", vatAmount: "150.00", totalAmount: "1150.00",
      lines: [], confidence: { supplierName: 0.9, invoiceNumber: 0.95, invoiceDate: 0.9, amounts: 0.99, vatNumbers: 0.8 },
      notes: "",
    }, 0.97);

    const parsed = extractionSchema.parse(wide);
    expect(parsed.documentKind).toBe("TAX_INVOICE");
    expect(parsed.invoiceNumber).toBe("260342");
    /* ثقةُ التصنيف من المرحلة الأولى — لا يخمّنها مخطّطُ النوع */
    expect(parsed.confidence.documentKind).toBe(0.97);
  });

  it("الإيصال يسمّي تاريخه ورقمه بغير اسميهما فيُترجَمان", () => {
    const wide = widen("RECEIPT", {
      beneficiaryName: "سرد للتجارة", beneficiaryAccount: "", senderName: "",
      referenceNumber: "FT26001", transferDate: "2026-08-11", totalAmount: "11600.00",
      confidence: { supplierName: 0.7, invoiceNumber: 0.6, invoiceDate: 0.9, amounts: 0.99, vatNumbers: 0 },
      notes: "",
    }, 0.9);

    const parsed = extractionSchema.parse(wide);
    expect(parsed.beneficiaryName).toBe("سرد للتجارة");
    expect(parsed.invoiceNumber).toBe("FT26001");
    expect(parsed.invoiceDate).toBe("2026-08-11");
  });

  /*
    هذا هو لبّ التخصيص: الحقل الفارغ في المخطّط الواحد غامض — أفارغٌ
    لأنّه غير موجود أم لأنّه لم يُقرأ؟ وبعده صار الجواب معلوماً بالبناء.
  */
  it("ما لم يُسأل عنه يُقال إنّه لم يُسأل — لا يُخلَط بما لم يُقرأ", () => {
    const wide = widen("RECEIPT", { totalAmount: "100.00", notes: "" }, 0.9) as { notes: string };
    expect(wide.notes).toContain("لا يحملها هذا النوع");
    expect(wide.notes).toContain("statementLines");
    expect(wide.notes).toContain("lines");
  });

  it("والفاتورة لا تُسأل عن أرصدة كشف", () => {
    expect(absentFieldsFor("TAX_INVOICE")).toContain("openingBalance");
    expect(absentFieldsFor("TAX_INVOICE")).toContain("statementLines");
    expect(absentFieldsFor("TAX_INVOICE")).not.toContain("invoiceNumber");
  });

  it("والكشف لا يُسأل عن بنود فاتورة", () => {
    expect(absentFieldsFor("STATEMENT")).toContain("lines");
    expect(absentFieldsFor("STATEMENT")).not.toContain("openingBalance");
  });

  it("التوسيع لا يخترع قيمة", () => {
    const wide = widen("TAX_INVOICE", {}, 0.5) as Record<string, unknown>;
    expect(wide.supplierNameAr).toBe("");
    expect(wide.totalAmount).toBe("");
    expect(wide.lines).toEqual([]);
  });
});

describe("خاناتُ السطر إلى بندٍ محسوم", () => {
  const cells = { quantity: "", packSize: "", unitPrice: "", unitPriceWithVat: "", lineDiscount: "", lineNet: "", lineVat: "", lineGross: "" };

  it("نادك: يُسأل عن كلّ عمود، والحسابُ يختار — وتُحفَظ الخاناتُ كما نُسخت", () => {
    const x = readingFrom("TAX_INVOICE", {
      subtotalAmount: "SAR 100.10 .ر.س", vatAmount: "15.02", totalAmount: "115.12",
      tableColumns: "الصنف | الكمية | UPC | السعر",
      lines: [{ description: "حليب طازج", ...cells, quantity: "+1 / 5", packSize: "6", unitPrice: "54.60 / 9.10", lineNet: "100.10" }],
    }, 0.9);
    expect(x.lines[0]).toMatchObject({ description: "حليب طازج", quantity: "11", unitPrice: "9.10", lineTotal: "100.10", check: "PROVEN" });
    expect(x.lines[0].cells?.quantity).toBe("+1 / 5");
    /* «SAR 100.10 .ر.س» مبلغٌ مقروء لا «غير معروف» */
    expect(x.subtotalAmount).toBe("100.10");
    expect("tableColumns" in x).toBe(false);
  });

  it("وما لم يُصنَّف يُقرأ بخاناته كذلك", () => {
    const x = readingFrom(null, {
      ...unclassified, subtotalAmount: "20.00", vatAmount: "3.00", totalAmount: "23.00",
      lines: [{ description: "نابكن", ...cells, quantity: "2", unitPrice: "10.00", lineNet: "20.00" }],
    }, 0);
    expect(x.lines[0]).toMatchObject({ quantity: "2", lineTotal: "20.00", check: "PROVEN" });
  });

  it("وقراءةٌ محفوظةٌ بالشكل القديم تبقى كما هي", () => {
    const old = { description: "بنّ", quantity: "2", unitPrice: "50.00", lineTotal: "100.00" };
    expect(solveReading(extractionSchema.parse({ ...unclassified, lines: [old] })).lines).toEqual([old]);
  });

  it("والحسمُ يُعاد على الصافي المصحَّح ولا يتراكم", () => {
    const narrow = { subtotalAmount: "", vatAmount: "", totalAmount: "", lines: [{ description: "كيك", ...cells, quantity: "2", unitPrice: "11.50", lineNet: "23.00" }] };
    const read = readingFrom("SIMPLIFIED_INVOICE", narrow, 0.9);
    expect(read.lines[0].check).toBe("BALANCED");
    const anchored = solveReading({ ...read, subtotalAmount: "20.00", vatAmount: "3.00", totalAmount: "23.00" });
    expect(anchored.lines[0]).toMatchObject({ quantity: "2", unitPrice: "10.00", lineTotal: "20.00", check: "PROVEN" });
    expect(solveReading(anchored)).toEqual(anchored);
  });

  it("ما يحمل بنوداً تُكبَّر له الصورة — لا الكشفُ ولا الإيصال", () => {
    expect(hasInvoiceLines("TAX_INVOICE")).toBe(true);
    expect(hasInvoiceLines(null)).toBe(true);
    expect(hasInvoiceLines("STATEMENT")).toBe(false);
    expect(hasInvoiceLines("RECEIPT")).toBe(false);
  });
});

const unclassified = {
  documentKind: "UNKNOWN", supplierNameAr: "", supplierNameEn: "", sellerVatNumber: "", sellerCrNumber: "", buyerNameAr: "", buyerVatNumber: "",
  invoiceNumber: "", invoiceDate: "", subtotalAmount: "", vatAmount: "", discountAmount: "", chargesAmount: "", totalAmount: "", beneficiaryName: "",
  lines: [], openingBalance: "", closingBalance: "", statementLines: [],
  confidence: { documentKind: 0, supplierName: 0, invoiceNumber: 0, invoiceDate: 0, amounts: 0, vatNumbers: 0 }, notes: "",
};

describe("مبالغُ الكشف بعلاماتها", () => {
  const statement = (over: Record<string, unknown>) => readingFrom("STATEMENT", {
    openingBalance: "0.00 ر.س", closingBalance: "6,235.00 مدين",
    statementLines: [
      { date: "2026-08-03", description: "فاتورة 281", ref: "281", debit: "150.00 ر.س", credit: "" },
      { date: "2026-08-26", description: "عملية الدفع", ref: "279", debit: "", credit: "750.00) ر.س(" },
    ],
    ...over,
  }, 0.9);

  it("العملةُ والقوسُ وكلمةُ «مدين» لا تُسقط المبلغ", () => {
    const r = statement({});
    expect(r.closingBalance).toBe("6235.00");
    expect(r.statementLines.map((l) => [l.debit, l.credit])).toEqual([["150.00 ر.س", ""], ["", "750.00"]]);
  });

  it("والرصيدُ الدائن لا يصير ديناً علينا", () => {
    expect(statement({ closingBalance: "500.00 دائن" }).closingBalance).toBe("500.00 دائن");
    expect(statement({ closingBalance: "(500.00)" }).closingBalance).toBe("(500.00)");
  });
});
